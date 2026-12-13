import type { DB } from '../db'
import type { Settings } from '@shared/types'
import { platform } from 'os'
import { defaultBackupDir, defaultReceiptsDir } from '../paths'

export function defaultSettings(): Settings {
  return {
    clinicName: 'Clinic',
    clinicNameAr: '',
    clinicAddress: '',
    clinicPhone: '',
    clinicWebsite: '',
    clinicLogo: null,
    currency: 'EGP',
    autoLockMinutes: 15,
    receiptDefaultLang: 'ar',
    receiptPaper: 'A5',
    receiptFooter: '',
    receiptsDir: defaultReceiptsDir(),
    backupDir: defaultBackupDir(),
    doctorWhatsapp: '',
    countryCode: '20',
    email: {
      enabled: false,
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: '',
      pass: '',
      from: '',
      doctorEmail: '',
      autoSend: true
    },
    lastAutoBackup: null,
    backupError: null,
    backupMissingPhotos: 0,
    backupCopyDir: '',
    lastBackupCopy: null,
    backupCopyError: null,
    printer: '',
    printSilent: false,
    rates: {}
  }
}

/** Written by the app itself. The settings screen sends back a copy of everything it loaded, so these are ignored. */
export const SYSTEM_KEYS: (keyof Settings)[] = ['lastAutoBackup', 'backupError', 'backupMissingPhotos', 'lastBackupCopy', 'backupCopyError']

let keysCache: (keyof Settings)[] | null = null
const keys = (): (keyof Settings)[] => (keysCache ??= Object.keys(defaultSettings()) as (keyof Settings)[])

export function getSettings(db: DB): Settings {
  const s = defaultSettings()
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
  for (const r of rows) {
    if (!(keys() as string[]).includes(r.key)) continue
    try {
      const v = JSON.parse(r.value)
      if (r.key === 'email') s.email = { ...s.email, ...v }
      else (s as unknown as Record<string, unknown>)[r.key] = v
    } catch {
      /* ignore corrupted value, keep default */
    }
  }
  // iPhone/iPad: the app's own folder gets a new path each time it is installed again or updated, so a saved path
  // soon points nowhere ("the folder cannot be found"). Its folders are always the current ones, never a saved path.
  if ((platform() as string) === 'ios') Object.assign(s, { backupDir: defaultBackupDir(), receiptsDir: defaultReceiptsDir(), backupCopyDir: '' })
  return s
}

/** Settings safe to send to the UI: the SMTP password is masked. */
/** A website as people read it: no https://, www. kept, no slash at the end. */
export const shortSite = (url: string): string => url.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')

export function getPublicSettings(db: DB): Settings & { emailPassSet: boolean } {
  const s = getSettings(db)
  const emailPassSet = !!s.email.pass
  return { ...s, email: { ...s.email, pass: '' }, emailPassSet }
}

export function saveSettings(db: DB, patch: Partial<Settings>): void {
  const current = getSettings(db)
  const stmt = db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  db.transaction(() => {
    for (const k of Object.keys(patch) as (keyof Settings)[]) {
      if (!keys().includes(k)) continue
      let v: unknown = patch[k]
      if (k === 'email') {
        const e = { ...current.email, ...(v as Settings['email']) }
        // An empty password from the UI means "keep the existing one".
        if (!e.pass) e.pass = current.email.pass
        e.port = Number(e.port) || 465
        v = e
      }
      if (k === 'clinicWebsite') v = String(v ?? '').trim().slice(0, 200)
      if (k === 'autoLockMinutes') v = Math.max(0, Math.min(240, Number(v) || 0))
      stmt.run(k, JSON.stringify(v))
    }
  })()
}
