/*
 * Electron, as far as windows/src/main uses it, on iPhone/iPad:
 * - the main window is the app's web view; `webContents.send` reaches its screens
 * - a hidden window (receipts) turns its HTML into a PDF or prints it with iOS
 * - open dialogs show the iOS file / photo picker; save dialogs write to a temporary file that the share sheet then offers
 * - shell opens links, shows files (Quick Look) and shares them
 */
import { later, N } from '../native'
import { readFileSync } from './fs'
import { buf } from './fs'
import { basename, join } from './path'

declare const __APP_VERSION__: string

// ---------- app ----------

let markReady: () => void = () => {}
const ready = new Promise<void>((r) => (markReady = r))
/** Swift starts the engine when the web view is there. */
export function start(): void {
  markReady()
}

const paths: Record<string, string> = {}
export const app = {
  // false: no Windows auto-updater (SideStore installs updates, see src/main/updater-ios.ts) and no developer tools
  isPackaged: false,
  getVersion: (): string => __APP_VERSION__,
  getName: (): string => 'Clinic Manager',
  getPath(name: string): string {
    if (paths[name]) return paths[name]
    const p = N().paths()
    if (name === 'userData' || name === 'appData') return p.userData
    if (name === 'documents' || name === 'downloads' || name === 'desktop') return p.documents
    if (name === 'temp') return p.tmp
    if (name === 'home') return p.home
    return p.userData
  },
  setPath(name: string, value: string): void {
    paths[name] = value
  },
  /** Bundled read-only files (receipt fonts): <app>/Web/engine/resources/... */
  getAppPath: (): string => N().paths().app,
  requestSingleInstanceLock: (): boolean => true,
  whenReady: (): Promise<void> => ready,
  on: (): void => undefined,
  once: (): void => undefined,
  quit: (): void => undefined,
  exit: (): void => N().reload(),
  relaunch: (): void => undefined
}

// ---------- IPC: the screens call handlers through Swift ----------

type Handler = (event: unknown, payload: unknown) => unknown
const handlers = new Map<string, Handler>()
/** Files a save dialog handed out during this call: shared once the call is done. */
let toShare: string[] = []

export const ipcMain = {
  handle(channel: string, fn: Handler): void {
    handlers.set(channel, fn)
  },
  removeHandler(channel: string): void {
    handlers.delete(channel)
  }
}

/** Swift calls this for window.api.invoke(channel, payload). Answers JSON. */
export async function invoke(channel: string, payloadJson: string): Promise<string> {
  // The first screen can ask before index.ts registered its handlers (that happens once the app is ready).
  if (!handlers.has(channel)) {
    await ready
    await new Promise((r) => setTimeout(r, 0))
  }
  const fn = handlers.get(channel)
  if (!fn) return JSON.stringify({ ok: false, error: 'internal', message: `No handler for ${channel}` })
  const payload = payloadJson === undefined || payloadJson === '' ? undefined : JSON.parse(payloadJson)
  // ipc.ts only lets file:// pages in (the packaged Windows app); the iOS bridge only ever carries the app's own page.
  const event = { senderFrame: { url: 'file:///index.html' }, sender: mainWindow?.webContents }
  toShare = []
  const res = await fn(event, payload)
  const files = toShare
  toShare = []
  const ok = !!res && typeof res === 'object' && (res as { ok?: boolean }).ok
  if (ok) for (const f of files) N().shareFile(f)
  return JSON.stringify(res ?? null)
}

// ---------- windows ----------

type Cb = (...a: unknown[]) => void
let mainWindow: BrowserWindow | null = null

class WebContents {
  html = ''
  constructor(private win: BrowserWindow) {}
  send(channel: string, data: unknown): void {
    if (this.win === mainWindow) N().emit(channel, JSON.stringify(data ?? null))
  }
  setWindowOpenHandler(): void {}
  on(): void {}
  once(): void {}
  async executeJavaScript(): Promise<boolean> {
    return true
  }
  async printToPDF(o: { pageSize?: string } = {}): Promise<Uint8Array> {
    const pdf = await later<Uint8Array>((id) => N().htmlToPdf(this.html, o.pageSize ?? 'A5', id))
    return buf(pdf)
  }
  print(o: { pageSize?: string }, cb?: (ok: boolean, reason: string) => void): void {
    later<boolean>((id) => N().printHtml(this.html, o?.pageSize ?? 'A5', id)).then(
      (ok) => cb?.(true, ok ? '' : 'cancelled'),
      (e) => cb?.(false, String((e as Error).message))
    )
  }
  async getPrintersAsync(): Promise<{ name: string; displayName: string; isDefault: boolean }[]> {
    return []
  }
}

export class BrowserWindow {
  private static all: BrowserWindow[] = []
  readonly webContents: WebContents
  private destroyed = false
  constructor(opts: { show?: boolean } = {}) {
    void opts
    this.webContents = new WebContents(this)
    // The first window is the main one (index.ts makes it with show:false and shows it on 'ready-to-show').
    if (!mainWindow) mainWindow = this
    BrowserWindow.all.push(this)
  }
  static getAllWindows(): BrowserWindow[] {
    return BrowserWindow.all.filter((w) => !w.destroyed)
  }
  static getFocusedWindow(): BrowserWindow | null {
    return mainWindow
  }
  async loadFile(file: string): Promise<void> {
    // The main window's page is already in the web view. A hidden one keeps its HTML for printToPDF / print.
    if (this !== mainWindow) this.webContents.html = readFileSync(file, 'utf8') as string
  }
  async loadURL(): Promise<void> {}
  once(event: string, cb: Cb): this {
    if (event === 'ready-to-show') setTimeout(cb, 0)
    return this
  }
  on(): this {
    return this
  }
  show(): void {}
  focus(): void {}
  restore(): void {}
  maximize(): void {}
  isMinimized(): boolean {
    return false
  }
  isMaximized(): boolean {
    return false
  }
  getNormalBounds(): { x: number; y: number; width: number; height: number } {
    return { x: 0, y: 0, width: 1024, height: 768 }
  }
  destroy(): void {
    this.destroyed = true
    BrowserWindow.all = BrowserWindow.all.filter((w) => w !== this)
  }
  close(): void {
    this.destroy()
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
}

export const screen = {
  getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 }, workArea: { x: 0, y: 0, width: 1280, height: 900 } }),
  getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1280, height: 900 } }]
}

/** iOS: coming back to the app is seen by the page itself (sync:now). */
export const powerMonitor = { on: (): void => undefined }

export const Menu = { setApplicationMenu: (): void => undefined, buildFromTemplate: () => ({}) }

// ---------- dialogs ----------

interface OpenOpts {
  title?: string
  filters?: { name: string; extensions: string[] }[]
  properties?: string[]
  defaultPath?: string
}

export const dialog = {
  async showOpenDialog(a: unknown, b?: OpenOpts): Promise<{ canceled: boolean; filePaths: string[] }> {
    const o = (b ?? a ?? {}) as OpenOpts
    const props = o.properties ?? []
    const exts = (o.filters ?? []).flatMap((f) => f.extensions).map((e) => e.toLowerCase())
    const req = {
      title: o.title ?? '',
      folder: props.includes('openDirectory'),
      multiple: props.includes('multiSelections'),
      extensions: exts,
      images: exts.length > 0 && exts.every((e) => ['jpg', 'jpeg', 'png', 'webp', 'heic', 'gif', 'svg'].includes(e))
    }
    const paths = await later<string[]>((id) => N().pickFiles(JSON.stringify(req), id))
    return { canceled: paths.length === 0, filePaths: paths }
  },
  async showSaveDialog(a: unknown, b?: { defaultPath?: string }): Promise<{ canceled: boolean; filePath?: string }> {
    const o = (b ?? a ?? {}) as { defaultPath?: string }
    const name = basename(o.defaultPath || 'file')
    const dir = join(N().paths().exports, String(Date.now()))
    N().mkdir(dir, true)
    const filePath = join(dir, name)
    toShare.push(filePath)
    return { canceled: false, filePath }
  },
  async showMessageBox(): Promise<{ response: number }> {
    return { response: 0 }
  },
  showErrorBox(title: string, text: string): void {
    console.error(title, text)
  }
}

// ---------- shell / clipboard ----------

export const shell = {
  async openExternal(url: string): Promise<void> {
    const ok = await later<boolean>((id) => N().openURL(url, id))
    if (!ok) throw new Error(`Cannot open ${url.split(':')[0]}`)
  },
  async openPath(file: string): Promise<string> {
    try {
      await later<boolean>((id) => N().previewFile(file, id))
      return ''
    } catch (e) {
      return String((e as Error).message)
    }
  },
  showItemInFolder(file: string): void {
    N().shareFile(file)
  }
}

export const clipboard = {
  readText: (): string => N().clipboardText() ?? '',
  writeText: (): void => undefined
}

export const contextBridge = { exposeInMainWorld: (): void => undefined }
export const ipcRenderer = {}
export type IpcMainInvokeEvent = { senderFrame?: { url: string } }

export default { app, ipcMain, BrowserWindow, screen, Menu, dialog, shell, clipboard }
