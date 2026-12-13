import { existsSync } from 'fs'
import { platform } from 'os'
import { parse, resolve, join } from 'path'
import type { BackupStatus } from '@shared/types'
import { broadcastChange } from './ipc'
import { dataDir, keystorePath, photosDir } from './paths'
import { getDb, getMasterKey, hasOpenDb } from './session'
import * as backup from './services/backup'
import { getSettings, saveSettings } from './services/settings'
import { syncOn } from './sync/log'
import { nowLocal } from './util'

const HOUR = 60 * 60 * 1000
const hoursSince = (t: string | null): number => (t ? (Date.now() - new Date(t.replace(' ', 'T')).getTime()) / HOUR : Infinity)

/** Would a copy here survive this PC's disk dying? Another drive, the network, or a synced cloud folder. */
export function isOffDisk(dir: string): boolean {
  const full = resolve(dir)
  const cloud = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter((x): x is string => !!x)
  if (cloud.some((c) => full.toLowerCase().startsWith(resolve(c).toLowerCase() + '\\'))) return true
  if (/[\\/](OneDrive[^\\/]*|Google Drive|My Drive|Dropbox|iCloudDrive)[\\/]/i.test(full + '\\')) return true
  return parse(full).root.toLowerCase() !== parse(resolve(dataDir())).root.toLowerCase()
}

export function backupStatus(): BackupStatus {
  const s = getSettings(getDb())
  const oneDrive = process.env.OneDrive
  // iPhone/iPad: no other folder can be chosen there, and its data is also on the other laptops (sync) and in the
  // device's own iCloud backup: "only on this PC" would be a warning nobody can act on.
  const offDisk = (platform() as string) === 'ios' || isOffDisk(s.backupDir) || (!!s.backupCopyDir && !!s.lastBackupCopy && isOffDisk(s.backupCopyDir))
  // With several laptops a missing photo is usually still on its way; the header shows those.
  const missing = syncOn(getDb()) ? 0 : s.backupMissingPhotos
  const bad = !!s.backupError || (s.lastAutoBackup !== null && hoursSince(s.lastAutoBackup) > 48)
  const copyLate = !!s.backupCopyDir && (s.lastBackupCopy === null ? !!s.backupCopyError : hoursSince(s.lastBackupCopy) > 7 * 24 || (!!s.backupCopyError && hoursSince(s.lastBackupCopy) > 48))
  return {
    level: bad ? 'bad' : missing > 0 || copyLate || !offDisk ? 'warn' : 'ok',
    last: s.lastAutoBackup,
    error: s.backupError,
    copyDir: s.backupCopyDir,
    lastCopy: s.lastBackupCopy,
    copyError: s.backupCopyError,
    copyLate,
    offDisk,
    missingPhotos: missing,
    oneDrive: oneDrive && existsSync(oneDrive) ? join(oneDrive, 'Clinic Manager Backups') : null
  }
}

/** A reason the screen can translate, or the technical text when it is something unusual. */
export function reason(e: unknown): string {
  const code = (e as NodeJS.ErrnoException)?.code ?? ''
  if (code === 'ENOSPC' || code === 'SQLITE_FULL') return 'full'
  if (['ENOENT', 'ENOTDIR', 'ENODEV', 'ENXIO', 'SQLITE_CANTOPEN'].includes(code)) return 'folder'
  if (['EACCES', 'EPERM', 'EROFS', 'EBUSY'].includes(code)) return 'denied'
  return String((e as Error)?.message ?? e).slice(0, 200)
}
let running: Promise<void> | null = null

/** One backup now: database + keys, photos, then the second copy. The result is stored for the status. */
export function runBackup(label: string): Promise<void> {
  // One at a time; a second request waits for the first and then makes its own.
  const next = (running ?? Promise.resolve()).catch(() => {}).then(() => doBackup(label))
  running = next
  return next.finally(() => {
    if (running === next) running = null
  })
}

async function doBackup(label: string): Promise<void> {
  if (!hasOpenDb()) return
  const db = getDb()
  const mk = Buffer.from(getMasterKey())
  const s = getSettings(db)
  // Logging out closes the database: results are only stored while it is still the same one.
  const store = (p: Parameters<typeof saveSettings>[1]): void => {
    if (hasOpenDb() && getDb() === db) saveSettings(db, p)
  }
  try {
    const files = backup.photoFiles(db)
    const file = backup.snapshot(db, mk, s.backupDir, label, keystorePath())
    const missing = await backup.copyPhotos(files, photosDir(), s.backupDir)
    backup.pruneBackups(s.backupDir, mk)
    store({ lastAutoBackup: nowLocal(), backupError: null, backupMissingPhotos: missing })
    await doMirror(file, s.backupCopyDir, mk, store)
  } catch (e) {
    console.error('backup failed', e)
    store({ backupError: reason(e) })
    throw e
  } finally {
    mk.fill(0)
    broadcastChange('backup:done')
  }
}

async function doMirror(file: string, copyDir: string, mk: Buffer, store: (p: Parameters<typeof saveSettings>[1]) => void): Promise<void> {
  if (!copyDir) return
  try {
    await backup.mirror(file, copyDir)
    backup.pruneBackups(copyDir, mk)
    store({ lastBackupCopy: nowLocal(), backupCopyError: null })
  } catch (e) {
    console.error('backup copy failed', e)
    store({ backupCopyError: reason(e) })
  }
}

/** At login and every hour: the daily backup, or only the second copy when its drive was missing last time. */
export async function backupIfDue(): Promise<void> {
  if (!hasOpenDb() || running) return
  const s = getSettings(getDb())
  try {
    if (hoursSince(s.lastAutoBackup) > 20 || s.backupError) await runBackup('daily')
    else if (s.backupCopyDir && hoursSince(s.lastBackupCopy) > 20) {
      const newest = backup.listAutoBackups(s.backupDir)[0]
      if (!newest) return
      const db = getDb()
      const mk = Buffer.from(getMasterKey())
      await doMirror(newest.path, s.backupCopyDir, mk, (p) => {
        if (hasOpenDb() && getDb() === db) saveSettings(db, p)
      })
      mk.fill(0)
      broadcastChange('backup:done')
    }
  } catch {
    /* stored in the status */
  }
}
