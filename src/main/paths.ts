import { app } from 'electron'
import { join } from 'path'
import { mkdirSync } from 'fs'

/** All user data lives in %APPDATA%/Clinic Manager, never in the install folder. */
export function dataDir(): string {
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  return dir
}

export const dbPath = (): string => join(dataDir(), 'clinic.db')
export const keystorePath = (): string => join(dataDir(), 'keystore.json')

export function photosDir(): string {
  const dir = join(dataDir(), 'photos')
  mkdirSync(dir, { recursive: true })
  return dir
}

export const defaultBackupDir = (): string => join(dataDir(), 'backups')
export const defaultReceiptsDir = (): string => join(app.getPath('documents'), 'Clinic Manager', 'Receipts')

/** Bundled read-only resources (fonts). Works in dev and inside the packaged asar. */
export const resourcePath = (...p: string[]): string => join(app.getAppPath(), 'resources', ...p)
