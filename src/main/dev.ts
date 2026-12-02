import { app } from 'electron'
import { existsSync, readdirSync, statSync } from 'fs'
import { arch, cpus, freemem, release, totalmem, uptime } from 'os'
import { join } from 'path'
import type { DevHealth } from '@shared/types'
import { MIGRATIONS, type DB } from './db'
import { dataDir, dbPath } from './paths'
import { listAudit } from './audit'
import { LOGIN_ACTIONS } from '@shared/access'
import type { AuditFilter, AuditPage } from '@shared/types'

/*
 * The developer screens: how the app is doing, never what is in it. Only counts, sizes, times and states: no patient,
 * product, invoice or money data. (Usernames are shown: they are who uses the app.)
 */

function folderSize(dir: string): { files: number; bytes: number } {
  let files = 0, bytes = 0
  const walk = (d: string): void => {
    let list: string[] = []
    try {
      list = readdirSync(d)
    } catch {
      return
    }
    for (const n of list) {
      const p = join(d, n)
      try {
        const s = statSync(p)
        if (s.isDirectory()) walk(p)
        else {
          files++
          bytes += s.size
        }
      } catch {
        /* gone meanwhile */
      }
    }
  }
  if (existsSync(dir)) walk(dir)
  return { files, bytes }
}

const size = (f: string): number => {
  try {
    return statSync(f).size
  } catch {
    return 0
  }
}

/** Rows per table: how much the clinic uses each part (numbers only). */
function tableRows(db: DB): { table: string; rows: number }[] {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]
  return names.map(({ name }) => ({ table: name, rows: (db.prepare(`SELECT count(*) AS c FROM "${name.replace(/"/g, '""')}"`).get() as { c: number }).c }))
}

export function health(db: DB, started: number): Omit<DevHealth, 'sync' | 'laptops' | 'backup' | 'updater' | 'emailWaiting' | 'backups'> {
  const mem = process.memoryUsage()
  const metrics = app.getAppMetrics()
  return {
    app: {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      packaged: app.isPackaged,
      os: `Windows ${release()} ${arch()}`,
      cpus: cpus().length,
      cpu: cpus()[0]?.model.trim() ?? '',
      memoryTotal: totalmem(),
      memoryFree: freemem(),
      pcUptime: uptime(),
      appUptime: Math.round((Date.now() - started) / 1000),
      mainMemory: mem.rss,
      appMemory: metrics.reduce((s, m) => s + m.memory.workingSetSize * 1024, 0),
      processes: metrics.length
    },
    database: {
      version: db.pragma('user_version', { simple: true }) as number,
      latest: MIGRATIONS.length,
      bytes: size(dbPath()) + size(dbPath() + '-wal'),
      check: String(db.pragma('quick_check', { simple: true })),
      tables: tableRows(db)
    },
    folders: { data: folderSize(dataDir()), photos: folderSize(join(dataDir(), 'photos')) }
  }
}

/** Logins, logouts and failed logins, newest first. */
export function logins(db: DB, f: AuditFilter): AuditPage {
  return listAudit(db, { ...f, actions: f.actions?.length ? f.actions.filter((a) => LOGIN_ACTIONS.includes(a)) : LOGIN_ACTIONS, q: undefined, qActions: undefined })
}
