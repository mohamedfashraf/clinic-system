import { ID } from '../ids'
import crypto from 'crypto'
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import type { AutoBackup, BackupHeader, SessionUser } from '@shared/types'
import { decryptBuffer, deriveKey, encryptBuffer, generateRecoveryCode, normalizeRecoveryCode, passwordIsStrong, randomKey, unwrapKey, wrapKey } from '../crypto'
import { migrate, openEncrypted, rekey, type DB } from '../db'
import { AppError, assert } from '../errors'
import { findKeystoreUser, loadKeystore, saveKeystore, type Keystore } from '../keystore'
import { defaultBackupDir, defaultReceiptsDir } from '../paths'
import { getSettings, saveSettings } from './settings'
import { audit } from '../audit'
import { createDevEscrow } from '../devkey'
import { nowLocal, stampForFile } from '../util'

/*
 * .clinicbak file layout (version 2):
 *   "CLINICBAK2"  (10 bytes magic)
 *   uint32 BE     header length
 *   header JSON   { ...BackupHeader, salt, dbSize, photos: [{ file, size }] }
 *   SQLCipher database (dbSize bytes) encrypted with scrypt(exportPassword, salt)
 *   the patient photos one after another, each AES-256-GCM(exportKey, "<file name>\n" + picture)
 * Version 1 ("CLINICBAK1", up to app 0.4.0) had no photos; it can still be restored.
 *
 * The export password is separate from any login password, so a backup can be
 * restored on a new PC with only that password.
 */
const MAGIC = Buffer.from('CLINICBAK2', 'ascii')
const MAGIC1 = Buffer.from('CLINICBAK1', 'ascii')

interface PhotoEntry {
  file: string
  size: number
}
type HeaderOnDisk = BackupHeader & { salt: string; dbSize?: number; photos?: PhotoEntry[] }

/** Photo files are named by the app. Anything else in a backup could write outside the photos folder. */
const PHOTO_NAME = /^[0-9a-f-]{36}\.bin$/

const tmpFile = (ext = '.db'): string => join(tmpdir(), `cm-${crypto.randomUUID()}${ext}`)
/** Let the window breathe between big files. */
const breathe = (): Promise<void> => new Promise((r) => setImmediate(r))

function safeUnlink(f: string): void {
  try {
    if (existsSync(f)) unlinkSync(f)
  } catch {
    /* ignore */
  }
}

/** Write next to the target, then rename: a half-written file never carries the real name. */
function writeWhole(target: string, data: Buffer): void {
  const part = `${target}.${crypto.randomUUID()}.part`
  try {
    writeFileSync(part, data)
    renameSync(part, target)
  } catch (e) {
    safeUnlink(part)
    throw e
  }
}

function copyWhole(from: string, to: string): void {
  const part = `${to}.${crypto.randomUUID()}.part`
  try {
    copyFileSync(from, part)
    assert(statSync(part).size === statSync(from).size, 'backup_incomplete')
    renameSync(part, to)
  } catch (e) {
    safeUnlink(part)
    throw e
  }
}

function counts(db: DB): BackupHeader['counts'] {
  const c = (sql: string): number => (db.prepare(sql).get() as { c: number }).c
  return {
    patients: c('SELECT count(*) AS c FROM patients'),
    invoices: c('SELECT count(*) AS c FROM invoices'),
    products: c('SELECT count(*) AS c FROM products'),
    photos: c('SELECT count(*) AS c FROM photos')
  }
}

/** The photo files this database refers to. */
export function photoFiles(db: DB): string[] {
  return (db.prepare('SELECT file FROM photos ORDER BY id').all() as { file: string }[]).map((r) => r.file).filter((f) => PHOTO_NAME.test(f))
}

/** Export the open database and its photos to an encrypted .clinicbak file protected by `exportPassword`. */
export async function exportBackup(
  db: DB,
  mk: Buffer,
  outFile: string,
  exportPassword: string,
  meta: { appVersion: string; clinicName: string },
  photosFolder: string
): Promise<BackupHeader & { missingPhotos: number }> {
  assert(passwordIsStrong(exportPassword), 'weak_password')
  const tmp = tmpFile()
  const body = tmpFile('.photos')
  const part = outFile + '.part'
  let bodyFd: number | null = null
  let fd: number | null = null
  try {
    db.prepare('VACUUM INTO ?').run(tmp) // consistent snapshot, still encrypted with mk
    const salt = crypto.randomBytes(16)
    const exportKey = await deriveKey(exportPassword, salt)
    const copy = openEncrypted(tmp, mk)
    const list = photoFiles(copy)
    const counted = counts(copy)
    rekey(copy, exportKey)
    copy.close()

    // Photos: decrypted and encrypted again with the export key, one at a time (never all in memory, never plain on disk).
    const photos: PhotoEntry[] = []
    let missing = 0
    bodyFd = openSync(body, 'w')
    for (const file of list) {
      let plain: Buffer
      try {
        plain = decryptBuffer(mk, readFileSync(join(photosFolder, file)))
      } catch {
        missing++
        continue
      }
      const blob = encryptBuffer(exportKey, Buffer.concat([Buffer.from(file + '\n', 'utf8'), plain]))
      writeSync(bodyFd, blob)
      photos.push({ file, size: blob.length })
      await breathe()
    }
    closeSync(bodyFd)
    bodyFd = null

    const header: HeaderOnDisk = {
      format: 'clinicbak',
      version: 2,
      createdAt: nowLocal(),
      appVersion: meta.appVersion,
      clinicName: meta.clinicName,
      counts: { ...counted, photos: photos.length },
      salt: salt.toString('base64'),
      dbSize: statSync(tmp).size,
      photos
    }
    const h = Buffer.from(JSON.stringify(header), 'utf8')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(h.length)
    fd = openSync(part, 'w')
    writeSync(fd, Buffer.concat([MAGIC, len, h]))
    for (const f of [tmp, body]) await appendFile(fd, f)
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    safeUnlink(outFile)
    renameSync(part, outFile)
    const { salt: _s, photos: _p, dbSize: _d, ...pub } = header
    void [_s, _p, _d]
    return { ...pub, missingPhotos: missing }
  } finally {
    if (bodyFd !== null) closeSync(bodyFd)
    if (fd !== null) closeSync(fd)
    safeUnlink(tmp)
    safeUnlink(body)
    safeUnlink(part)
  }
}

async function appendFile(to: number, from: string): Promise<void> {
  const fd = openSync(from, 'r')
  try {
    const buf = Buffer.alloc(4 * 1024 * 1024)
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null)
      if (n === 0) break
      writeSync(to, buf, 0, n)
      await breathe()
    }
  } finally {
    closeSync(fd)
  }
}

function readHeader(file: string): { header: HeaderOnDisk; start: number; dbSize: number } {
  assert(existsSync(file), 'file_not_found')
  const size = statSync(file).size
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(14)
    if (size < 14 || readSync(fd, head, 0, 14, 0) < 14) throw new AppError('not_a_backup')
    const magic = head.subarray(0, 10)
    if (!magic.equals(MAGIC) && !magic.equals(MAGIC1)) throw new AppError('not_a_backup')
    const len = head.readUInt32BE(10)
    const start = 14 + len
    if (start > size) throw new AppError('not_a_backup')
    const json = Buffer.alloc(len)
    readSync(fd, json, 0, len, 14)
    let header: HeaderOnDisk
    try {
      header = JSON.parse(json.toString('utf8'))
    } catch {
      throw new AppError('not_a_backup')
    }
    assert(header.format === 'clinicbak', 'not_a_backup')
    const dbSize = header.dbSize ?? size - start
    const photosSize = (header.photos ?? []).reduce((s, p) => s + p.size, 0)
    // Cut short (a USB drive pulled out, a copy that did not finish).
    assert(start + dbSize + photosSize === size, 'backup_corrupted')
    return { header, start, dbSize }
  } finally {
    closeSync(fd)
  }
}

export function readBackupHeader(file: string): BackupHeader {
  const { salt: _s, photos: _p, dbSize: _d, ...pub } = readHeader(file).header
  void [_s, _p, _d]
  return pub
}

/**
 * Decrypt a backup with its export password and re-encrypt it with `newKey`.
 * Returns the path of a temp DB file ready to be moved into place. Its photos go to `photosFolder` (under their own
 * names, so existing photos are not touched). Everything is checked before anything is returned.
 */
export async function decryptBackupTo(file: string, exportPassword: string, newKey: Buffer, photosFolder: string): Promise<string> {
  const { header, start, dbSize } = readHeader(file)
  const exportKey = await deriveKey(exportPassword ?? '', Buffer.from(header.salt, 'base64'))
  const tmp = tmpFile()
  const fd = openSync(file, 'r')
  const staged: { part: string; target: string }[] = []
  try {
    const out = openSync(tmp, 'w')
    try {
      const buf = Buffer.alloc(4 * 1024 * 1024)
      for (let at = 0; at < dbSize; ) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, dbSize - at), start + at)
        assert(n > 0, 'backup_corrupted')
        writeSync(out, buf, 0, n)
        at += n
        await breathe()
      }
    } finally {
      closeSync(out)
    }
    let db: DB
    try {
      db = openEncrypted(tmp, exportKey)
    } catch {
      throw new AppError('wrong_export_password')
    }
    try {
      const check = db.pragma('quick_check', { simple: true })
      assert(check === 'ok', 'backup_corrupted')
      migrate(db) // bring an older backup up to the current schema
      rekey(db, newKey)
    } finally {
      db.close()
    }
    let at = start + dbSize
    for (const p of header.photos ?? []) {
      assert(PHOTO_NAME.test(p.file), 'backup_corrupted')
      const blob = Buffer.alloc(p.size)
      readSync(fd, blob, 0, p.size, at)
      at += p.size
      let plain: Buffer
      try {
        plain = decryptBuffer(exportKey, blob)
      } catch {
        throw new AppError('backup_corrupted')
      }
      const name = Buffer.from(p.file + '\n', 'utf8')
      assert(plain.subarray(0, name.length).equals(name), 'backup_corrupted')
      mkdirSync(photosFolder, { recursive: true })
      const target = join(photosFolder, p.file)
      const part = `${target}.${crypto.randomUUID()}.part`
      staged.push({ part, target })
      writeFileSync(part, encryptBuffer(newKey, plain.subarray(name.length)))
      await breathe()
    }
    for (const s of staged) renameSync(s.part, s.target)
    return tmp
  } catch (e) {
    for (const s of staged) safeUnlink(s.part)
    safeUnlink(tmp)
    throw e
  } finally {
    closeSync(fd)
  }
}

/**
 * After importing, make sure the importing admin can still log in:
 * keep keystore entries only for users present in the imported DB, and ensure `admin` exists there.
 */
export function reconcileUsers(db: DB, ks: Keystore, admin: { username: string; displayName: string }): number {
  const rows = db.prepare('SELECT id, username FROM users').all() as { id: number; username: string }[]
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
  const namesOf = (k: Keystore['users'][number]): string[] => [k.username, ...(k.old ?? [])]
  const adminEntry = ks.users.find((k) => same(k.username, admin.username))
  // The backup may know someone by an earlier username.
  const find = (names: string[]): (typeof rows)[number] | undefined =>
    names.map((n) => rows.find((r) => same(r.username, n))).find((r) => r !== undefined)
  ks.users = ks.users
    .map((k): Keystore['users'][number] | null => {
      const match = find(namesOf(k))
      return match ? { ...k, id: match.id, username: match.username, old: namesOf(k).filter((n) => !same(n, match.username)) } : null
    })
    .filter((k): k is Keystore['users'][number] => k !== null)
  let row = find(adminEntry ? namesOf(adminEntry) : [admin.username])
  if (!row) {
    const id = Number(
      db
        .prepare(`INSERT INTO users(id, username, display_name, role, active, created_at) VALUES (${ID('users')},?,?,'admin',1,?)`)
        .run(admin.username, admin.displayName, nowLocal()).lastInsertRowid
    )
    row = { id, username: admin.username }
  } else {
    db.prepare("UPDATE users SET role = 'admin', access = NULL, active = 1 WHERE id = ?").run(row.id)
  }
  // The backup doesn't know this admin at all: keep their password, or nobody could log in.
  const { id } = row
  if (adminEntry && !ks.users.some((k) => k.id === id)) ks.users.push({ ...adminEntry, id })
  return id
}

/** Restore a .clinicbak on a fresh install: new master key, new admin password, new recovery code. */
export async function restoreOnFreshInstall(opts: {
  file: string
  exportPassword: string
  username: string
  password: string
  dbFile: string
  photosFolder: string
}): Promise<{ recoveryCode: string; mk: Buffer; userId: number }> {
  assert(passwordIsStrong(opts.password), 'weak_password')
  const mk = randomKey()
  const tmp = await decryptBackupTo(opts.file, opts.exportPassword, mk, opts.photosFolder)
  clearSidecars(opts.dbFile)
  copyFileSync(tmp, opts.dbFile)
  safeUnlink(tmp)
  const db = openEncrypted(opts.dbFile, mk)
  const recoveryCode = generateRecoveryCode()
  const ks: Keystore = { version: 1, createdAt: nowLocal(), users: [], recovery: await wrapKey(mk, recoveryCode), failed: {}, ...(await createDevEscrow(mk)) }
  const userId = reconcileUsers(db, ks, { username: opts.username.trim(), displayName: opts.username.trim() })
  ks.users.push({ id: userId, username: opts.username.trim(), wrapped: await wrapKey(mk, opts.password) })
  audit(db, { id: userId, username: opts.username, displayName: opts.username, role: 'admin', access: null }, 'backup_restored_fresh')
  fixFolders(db)
  db.close()
  saveKeystore(ks)
  return { recoveryCode, mk, userId }
}

// ---------- automatic backups (daily, before updates, before imports) ----------

/** A leftover journal of the previous database must never be applied to the restored one. */
export function clearSidecars(dbFile: string): void {
  for (const x of ['-wal', '-shm', '-journal']) safeUnlink(dbFile + x)
}

/** On a new PC the old folders may not exist (another Windows user, no drive D:): use the defaults. */
export function fixFolders(db: DB, defaults = false): void {
  // What another PC recorded says nothing about this one: the next login makes a fresh backup.
  saveSettings(db, { lastAutoBackup: null, backupError: null, backupMissingPhotos: 0, lastBackupCopy: null, backupCopyError: null })
  const s = getSettings(db)
  const usable = (d: string): boolean => {
    try {
      mkdirSync(d, { recursive: true })
      return true
    } catch {
      return false
    }
  }
  if (defaults || !usable(s.receiptsDir)) saveSettings(db, { receiptsDir: defaultReceiptsDir() })
  if (defaults || !usable(s.backupDir)) saveSettings(db, { backupDir: defaultBackupDir() })
}

/**
 * Snapshot the DB together with keystore.json, so it can be restored with the passwords of that time.
 * The snapshot is opened and checked before it gets its real name: a listed backup is a readable one.
 * The photos it needs are copied by copyPhotos.
 */
export function snapshot(db: DB, mk: Buffer, dir: string, label: string, keystoreFile: string): string {
  mkdirSync(dir, { recursive: true })
  const base = join(dir, `clinic-${label}-${stampForFile()}`)
  const part = base + '.part'
  safeUnlink(part)
  try {
    db.prepare('VACUUM INTO ?').run(part)
    const check = openEncrypted(part, mk)
    try {
      assert(check.pragma('quick_check', { simple: true }) === 'ok', 'backup_corrupted')
    } finally {
      check.close()
    }
    clearSidecars(part)
    copyWhole(keystoreFile, base + '.keystore.json')
    renameSync(part, base + '.db')
  } catch (e) {
    safeUnlink(part)
    throw e
  }
  return base + '.db'
}

/** The photos kept next to the automatic backups. They are already encrypted, never change, and are copied once. */
export const backupPhotosDir = (dir: string): string => join(dir, 'photos')

/**
 * Copy photo files that are not in the backup yet. A photo missing here but present in the backup is put back.
 * Returns how many exist in neither place.
 */
export async function copyPhotos(files: string[], photosFolder: string, dir: string): Promise<number> {
  const to = backupPhotosDir(dir)
  if (files.length) mkdirSync(to, { recursive: true })
  let missing = 0
  for (const f of files) {
    const a = join(photosFolder, f)
    const b = join(to, f)
    const here = existsSync(a)
    const there = existsSync(b)
    if (here && (!there || statSync(a).size !== statSync(b).size)) {
      copyWhole(a, b)
      await breathe()
    } else if (!here && there) copyWhole(b, a)
    else if (!here) missing++
  }
  return missing
}

/** Copy one automatic backup (and the photos kept beside it) to a second folder: USB drive, OneDrive... */
export async function mirror(dbFile: string, copyDir: string): Promise<void> {
  mkdirSync(copyDir, { recursive: true })
  const from = dirname(dbFile)
  const name = dbFile.slice(from.length + 1)
  const ks = name.replace(/\.db$/, '.keystore.json')
  copyWhole(join(from, ks), join(copyDir, ks))
  copyWhole(dbFile, join(copyDir, name))
  const photos = backupPhotosDir(from)
  if (!existsSync(photos)) return
  const to = backupPhotosDir(copyDir)
  mkdirSync(to, { recursive: true })
  for (const f of readdirSync(photos)) {
    if (!PHOTO_NAME.test(f)) continue
    const b = join(to, f)
    if (existsSync(b) && statSync(b).size === statSync(join(photos, f)).size) continue
    copyWhole(join(photos, f), b)
    await breathe()
  }
}

/** What an automatic backup file contains, without opening it (it is encrypted). */
export function isAutoBackup(file: string): boolean {
  return /clinic-[^\\/]*\.db$/.test(file) && existsSync(file.replace(/\.db$/, '.keystore.json'))
}

/**
 * New PC: restore an automatic backup (from a USB drive, OneDrive, the old disk) with the username and password it
 * had, or with the recovery code in place of the password. Everything is checked before anything is written.
 */
export async function restoreAutoOnFreshInstall(opts: {
  file: string
  username: string
  password: string
  dbFile: string
  keystoreFile: string
  photosFolder: string
}): Promise<{ byCode: boolean; missingPhotos: number }> {
  assert(isAutoBackup(opts.file), 'not_a_backup')
  let ks: Keystore | null = null
  try {
    ks = loadKeystore(opts.file.replace(/\.db$/, '.keystore.json'))
  } catch {
    /* damaged */
  }
  if (!ks?.users) throw new AppError('backup_corrupted')
  const entry = findKeystoreUser(ks, opts.username ?? '')
  let mk = entry ? await unwrapKey(entry.wrapped, opts.password ?? '') : null
  const byCode = !mk
  if (!mk) mk = await unwrapKey(ks.recovery, normalizeRecoveryCode(opts.password ?? ''))
  if (!mk) throw new AppError('invalid_credentials')

  const tmp = tmpFile()
  try {
    copyFileSync(opts.file, tmp)
    let db: DB
    try {
      db = openEncrypted(tmp, mk)
    } catch {
      throw new AppError('backup_corrupted')
    }
    let files: string[]
    try {
      assert(db.pragma('quick_check', { simple: true }) === 'ok', 'backup_corrupted')
      migrate(db)
      files = photoFiles(db)
      fixFolders(db)
      audit(db, null, 'auto_backup_restored', 'backup', null, { file: opts.file.split(/[\\/]/).pop() })
      db.pragma('wal_checkpoint(TRUNCATE)')
    } finally {
      db.close()
    }
    const missingPhotos = await restorePhotos(files, dirname(opts.file), opts.photosFolder)
    clearSidecars(opts.dbFile)
    copyFileSync(tmp, opts.dbFile)
    // The key file goes last: until it is there, the app still counts as not set up and the restore can be repeated.
    saveKeystore({ ...ks, failed: {} }, opts.keystoreFile)
    return { byCode, missingPhotos }
  } finally {
    safeUnlink(tmp)
    clearSidecars(tmp)
    mk.fill(0)
  }
}

/** Put back the photos an automatic backup needs. Returns how many are in neither place. */
export async function restorePhotos(files: string[], dir: string, photosFolder: string): Promise<number> {
  mkdirSync(photosFolder, { recursive: true })
  let missing = 0
  for (const f of files) {
    const a = join(photosFolder, f)
    const b = join(backupPhotosDir(dir), f)
    if (existsSync(a)) continue
    if (existsSync(b)) {
      copyWhole(b, a)
      await breathe()
    } else missing++
  }
  return missing
}

export function listAutoBackups(dir: string): AutoBackup[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => /^clinic-.*\.db$/.test(f) && existsSync(join(dir, f.replace(/\.db$/, '.keystore.json'))))
    .map((f) => {
      const st = statSync(join(dir, f))
      return { name: f, path: join(dir, f), createdAt: st.mtime.toISOString(), size: st.size }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * Keep the newest `keep` daily backups (others like pre-update / pre-import keep their own 10).
 * A photo is removed from the backup only when none of the kept backups needs it any more; if one of them can't be
 * read, no photo is removed.
 */
export function pruneBackups(dir: string, mk: Buffer, keep = 14): void {
  const all = listAutoBackups(dir)
  const groups = new Map<string, AutoBackup[]>()
  for (const b of all) {
    const label = b.name.split('-')[1] ?? 'other'
    groups.set(label, [...(groups.get(label) ?? []), b])
  }
  const kept: AutoBackup[] = []
  for (const [label, list] of groups) {
    const limit = label === 'daily' ? keep : 10
    kept.push(...list.slice(0, limit))
    for (const b of list.slice(limit)) {
      safeUnlink(b.path)
      safeUnlink(b.path.replace(/\.db$/, '.keystore.json'))
    }
  }
  const photos = backupPhotosDir(dir)
  if (!existsSync(photos) || kept.length === 0) return
  const needed = new Set<string>()
  try {
    for (const b of kept) {
      const db = openEncrypted(b.path, mk)
      try {
        for (const f of photoFiles(db)) needed.add(f)
      } finally {
        db.close()
        clearSidecars(b.path)
      }
    }
  } catch {
    return
  }
  for (const f of readdirSync(photos)) {
    if (PHOTO_NAME.test(f) && !needed.has(f)) safeUnlink(join(photos, f))
  }
}

export function auditBackup(db: DB, user: SessionUser | null, action: string, details?: unknown): void {
  audit(db, user, action, 'backup', null, details)
}

export { loadKeystore }
