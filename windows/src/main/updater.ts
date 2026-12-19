import { app, BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { platform } from 'os'
import type { UpdaterStatus } from '@shared/types'
import { findIosUpdate, openIosUpdate } from './updater-ios'
import { reasonOf, retryOnce } from '@shared/exceptions'

// iPhone/iPad: the same button, but SideStore does the installing (updater-ios.ts).
const IOS = (platform() as string) === 'ios'

let status: UpdaterStatus = { state: 'idle' }
let beforeInstall: () => Promise<void> | void = () => {}
// The check the app runs by itself is silent: nothing shows unless there is a new version.
let quiet = false
let found = ''
let foundSize = 0
// While a check or download runs, its own catch reports the error (after the quiet second try), not the event.
let running = 0

/** A failed check or download, in plain words; the technical text goes to the developer log. */
function failed(during: 'check' | 'download', e: unknown): void {
  const message = String((e as Error)?.message ?? e).slice(0, 300)
  console.error(`[updater:${during}]`, message)
  send({ state: 'error', reason: reasonOf(e), message, during, ...(during === 'download' && { version: found, size: foundSize }) })
}
/** Nothing new. A silent check only notes it (the About page shows it); it never replaces something more important. */
function latest(version: string): void {
  if (!quiet || ['idle', 'not-available', 'error'].includes(status.state)) send({ state: 'not-available', version })
}

function send(s: UpdaterStatus): void {
  status = s
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('updater:status', s)
}

function notesToText(n: unknown): string {
  if (!n) return ''
  const raw = Array.isArray(n) ? n.map((x: { note?: string }) => x.note ?? '').join('\n') : String(n)
  return raw.replace(/<[^>]+>/g, '').trim().slice(0, 2000)
}

// Read latest.yml straight from the newest GitHub release. GitHub redirects this link to the release marked
// 'latest'. The default github provider first loads the /releases/latest page, which can fail (504) even
// while the release files download fine.
const FEED = 'https://github.com/mohamedfashraf/clinic-system/releases/latest/download'

/** Updates come from this repo's GitHub Releases. */
export function initUpdater(onBeforeInstall: () => void): void {
  beforeInstall = onBeforeInstall
  if (IOS) {
    setTimeout(() => void check(true), 5_000)
    setInterval(() => void check(true), 60 * 60 * 1000)
    return
  }
  if (!app.isPackaged) {
    status = { state: 'dev' }
    return
  }
  autoUpdater.setFeedURL({ provider: 'generic', url: FEED })
  autoUpdater.autoDownload = false
  // Only "Restart to update" installs: it backs up the database first.
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.on('checking-for-update', () => {
    if (!quiet) send({ state: 'checking' })
  })
  autoUpdater.on('update-available', (i) => {
    found = i.version
    foundSize = (i.files ?? []).reduce((s, f) => s + (f.size ?? 0), 0)
    send({
      state: 'available',
      version: i.version,
      notes: notesToText(i.releaseNotes),
      size: foundSize
    })
  })
  autoUpdater.on('update-not-available', (i) => latest(i.version))
  autoUpdater.on('download-progress', (p) =>
    send({ state: 'downloading', version: found, percent: p.percent, transferred: p.transferred, total: p.total, bytesPerSecond: p.bytesPerSecond })
  )
  autoUpdater.on('update-downloaded', (i) => send({ state: 'downloaded', version: i.version }))
  autoUpdater.on('error', (e) => {
    if (!running && !quiet) failed('check', e)
  })

  setTimeout(() => void check(true), 10_000)
  setInterval(() => void check(true), 6 * 60 * 60 * 1000)
}

export function getUpdaterStatus(): UpdaterStatus {
  return status
}

async function check(silent: boolean): Promise<void> {
  // Never disturb a download, a ready update, or one that is already offered.
  if (downloading || status.state === 'downloaded') return
  if (silent && (status.state === 'checking' || status.state === 'available')) return
  quiet = silent
  running++
  try {
    if (IOS) {
      // A short internet blip (the Wi-Fi reconnecting) gets one quiet second try.
      const u = await retryOnce(() => findIosUpdate())
      if (u) {
        found = u.version
        foundSize = u.size
        send({ state: 'available', version: u.version, notes: '', size: u.size })
      } else latest(app.getVersion())
      return
    }
    await retryOnce(() => autoUpdater.checkForUpdates())
  } catch (e) {
    if (!quiet) failed('check', e)
  } finally {
    running--
  }
}

/** "Check for updates" was pressed. Only offers the update; downloading needs its own click. */
export async function checkForUpdates(): Promise<UpdaterStatus> {
  if (!app.isPackaged && !IOS) return { state: 'dev' }
  if (!downloading && status.state !== 'downloaded') send({ state: 'checking' })
  await check(false)
  return status
}

let downloading = false
export async function downloadUpdate(): Promise<void> {
  if (IOS) return handToSideStore()
  if (!app.isPackaged || downloading || status.state === 'downloaded') return
  downloading = true
  quiet = false
  // Show 0% right away so the button turns into the progress bar immediately.
  if (status.state === 'available' || status.state === 'error') send({ state: 'downloading', version: found, percent: 0, transferred: 0, total: foundSize, bytesPerSecond: 0 })
  running++
  try {
    await retryOnce(() => autoUpdater.downloadUpdate())
  } catch (e) {
    failed('download', e)
  } finally {
    running--
    downloading = false
  }
}

/** iPhone/iPad: a safety backup, then SideStore takes over. The button stays, in case the person cancels there. */
async function handToSideStore(): Promise<void> {
  if (downloading || !(status.state === 'available' || (status.state === 'error' && status.during === 'download'))) return
  downloading = true
  try {
    try {
      await beforeInstall()
    } catch (e) {
      console.error('pre-update backup failed', e)
    }
    await openIosUpdate(found)
  } finally {
    downloading = false
  }
}

export async function installUpdate(): Promise<void> {
  if (!app.isPackaged) return
  try {
    await beforeInstall() // safety backup of the database
  } catch (e) {
    console.error('pre-update backup failed', e)
  }
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
}
