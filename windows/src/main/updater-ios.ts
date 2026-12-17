import { app, shell } from 'electron'
import { isNewer } from '@shared/version'

/*
 * iPhone/iPad: an app cannot replace itself there, so the update is handed to SideStore, which downloads, signs and
 * installs it over this one (the data stays). SideStore shows its own question before it installs.
 */
const REPO = 'https://github.com/mohamedfashraf/clinic-system/releases'
const ipa = (v: string): string => `${REPO}/download/v${v}/ClinicManager-${v}.ipa`

export interface IosUpdate {
  version: string
  size: number
}

/** The newest release if it is newer than this app and has its iPhone file; null = this one is the latest. */
export async function findIosUpdate(): Promise<IosUpdate | null> {
  const r = await fetch(`${REPO}/latest/download/latest.yml`, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`latest.yml: ${r.status}`)
  // Only plain numbers: the version becomes part of the link given to SideStore.
  const version = /^version:\s*['"]?(\d+\.\d+\.\d+)['"]?\s*$/m.exec(await r.text())?.[1]
  if (!version) throw new Error('latest.yml: no version')
  if (!isNewer(version, app.getVersion())) return null
  const file = await fetch(ipa(version), { method: 'HEAD', signal: AbortSignal.timeout(20_000) })
  if (file.status === 404) return null
  if (!file.ok) throw new Error(`ipa: ${file.status}`)
  return { version, size: Number(file.headers.get('content-length')) || 0 }
}

/** Opens SideStore with the new version; without SideStore, the download page. */
export async function openIosUpdate(version: string): Promise<void> {
  try {
    await shell.openExternal(`sidestore://install?url=${encodeURIComponent(ipa(version))}`)
  } catch {
    await shell.openExternal(`${REPO}/latest`)
  }
}
