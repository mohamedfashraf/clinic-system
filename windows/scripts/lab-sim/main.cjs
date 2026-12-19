/*
 * The test lab's simulator (started by scripts/lab.mjs, never on its own): the lab's control panel and each iPad/iPhone as
 * its own window, drawn as the device (body, camera, clock, home bar) with the app's screens inside. No browser bars.
 * The iPhone engine runs in lab.mjs; this window talks to it over the lab's local address (LAB_URL).
 */
const { app, BrowserWindow, ipcMain, screen } = require('electron')
const path = require('path')
const { spawnSync } = require('child_process')
const fs = require('fs')

const LAB_URL = process.env.LAB_URL
// Its own profile folder, so it never shares one with the real app (or the real app's cache).
app.setPath('userData', process.env.LAB_PROFILE)

const devices = new Map() // name -> window
const specs = new Map() // webContents id -> what that device is
// The page and the app inside it ask what device they are (the app frame cannot read files itself).
ipcMain.on('lab-spec', (e) => { const s = specs.get(e.sender.id); e.returnValue = s ? { ...s, bridgeText: fs.readFileSync(s.bridge, 'utf8') } : null })
let panel = null

ipcMain.handle('lab-api', async (_e, channel, payload) => {
  const r = await fetch(LAB_URL + '/lab/api', { method: 'POST', body: JSON.stringify({ channel, payload }) })
  return r.text()
})
// The app tells the device its colours (dark or light): the clock and the home bar follow it, like on a real iPhone.
ipcMain.on('lab-look', (e, look) => e.sender.send('lab-look-top', look))
// The keyboard: a field in the app got or lost focus (to the frame, which draws the keyboard), a key was tapped (to the app).
ipcMain.on('lab-kb', (e, mode) => e.sender.send('lab-kb-top', mode))
ipcMain.on('lab-key', (e, k) => { for (const f of e.sender.mainFrame.framesInSubtree) if (f !== e.sender.mainFrame) f.send('lab-key', k) })
ipcMain.on('lab-close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())
ipcMain.on('lab-rotate', (e) => {
  for (const [name, w] of devices) if (w.webContents === e.sender) { globalThis.labRotate?.(name); w.close() }
})

ipcMain.on('lab-switch', (e, target) => {
  // Close this one only once the other is open (the Windows laptop takes a few seconds): closing the last device first
  // would end the lab.
  for (const [, w] of devices) if (w.webContents === e.sender) fetch(LAB_URL + '/lab/open/' + target, { method: 'POST' }).finally(() => w.close())
})

globalThis.labEmit = (event, json) => {
  for (const w of devices.values()) for (const f of w.webContents.mainFrame.framesInSubtree) if (f !== w.webContents.mainFrame) f.send('lab-emit', event, json)
}

const TOOLBAR = 40
const BAR_W = 400
// Size: the device's real size, or as big as fits the screen (the ruler button; remembered between runs).
// Real size = the screen's real pixels per inch (screen-dpi.ps1) against the device's points per inch:
// iPads 264 ppi at 2x = 132, iPhone 17 / Pro Max 460 ppi at 3x = 153.3.
const SIZE_FILE = path.join(process.env.LAB_PROFILE, 'lab-size.json')
// Real size by default (owner: "be the actual iPad size"); the ruler button switches to fit the screen.
let real = true
try { real = JSON.parse(fs.readFileSync(SIZE_FILE, 'utf8')).real !== false } catch {}
const dpis = new Map() // display id -> real pixels per inch
function screenDpi(d) {
  if (!dpis.has(d.id)) {
    const p = screen.dipToScreenPoint({ x: d.bounds.x + 10, y: d.bounds.y + 10 })
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'screen-dpi.ps1'), String(Math.round(p.x)), String(Math.round(p.y))], { encoding: 'utf8' })
    const n = Number(String(r.stdout).trim())
    dpis.set(d.id, n > 30 && n < 1000 ? n : 0)
  }
  return dpis.get(d.id)
}
function sizeFor(spec, d) {
  const a = d.workArea
  const W = spec.w + 2 * spec.bezel
  const H = spec.h + 2 * spec.bezel
  const fit = Math.min(1, (a.height - TOOLBAR - 16) / H, (a.width - 330) / W)
  const dpi = real ? screenDpi(d) : 0
  // Bigger than the screen at real size: as big as fits (the button says so).
  const scale = dpi ? Math.min(fit, dpi / d.scaleFactor / (spec.kind === 'iphone' ? 460 / 3 : 132)) : fit
  // Never narrower than the bar above it (a small phone at real size on a big screen); the device sits in the middle.
  return { scale, real: !!dpi, cut: !!dpi && scale === fit, width: Math.max(BAR_W, Math.ceil(W * scale)), height: Math.ceil(H * scale) + TOOLBAR }
}
ipcMain.on('lab-size', () => {
  real = !real
  fs.writeFileSync(SIZE_FILE, JSON.stringify({ real }))
  for (const w of devices.values()) {
    const spec = specs.get(w.webContents.id)
    const b = w.getBounds()
    const z = sizeFor(spec, screen.getDisplayMatching(b))
    spec.scale = z.scale
    w.setResizable(true)
    w.setBounds({ x: b.x, y: b.y, width: z.width, height: z.height })
    w.setResizable(false)
    w.webContents.send('lab-scale', z)
  }
})

globalThis.labOpen = (spec) => {
  const old = devices.get(spec.name)
  if (old) return old.focus()
  const a = screen.getPrimaryDisplay().workArea
  const z = sizeFor(spec, screen.getPrimaryDisplay())
  const scale = z.scale
  const n = devices.size
  const w = new BrowserWindow({
    x: a.x + 310 + 28 * n, y: a.y + 8 + 24 * n,
    width: z.width, height: z.height,
    frame: false, transparent: true, resizable: false, hasShadow: false, maximizable: false,
    title: spec.label, backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegrationInSubFrames: true, contextIsolation: false, sandbox: false
    }
  })
  specs.set(w.webContents.id, { ...spec, scale, real: z.real, cut: z.cut })
  w.webContents.setUserAgent(spec.ua)
  // Errors in the device's page go to the lab's log.
  const log = (t) => fs.appendFileSync(path.join(path.dirname(process.env.LAB_PROFILE), 'sim.log'), `[${spec.label}] ${t}\n`)
  w.webContents.on('console-message', (e) => e.level === 'error' && log(e.message))
  w.webContents.on('preload-error', (_e, file, err) => log('preload: ' + err.stack))
  w.webContents.on('did-fail-load', (_e, code, desc, url) => log(`load failed ${desc} ${url}`))
  w.loadFile(path.join(__dirname, 'device.html'))
  devices.set(spec.name, w)
  w.on('closed', () => devices.delete(spec.name))
  // The bar on top is how a device is moved: never let it go above the screen (it can't be grabbed back there).
  w.on('moved', () => {
    const [x, y] = w.getPosition()
    const top = screen.getDisplayNearestPoint({ x, y }).workArea.y
    if (y < top) w.setPosition(x, top)
  })
}

/** Live: a simulator file was saved (keyboard, frame, status bar): every device redraws, the page stays where it was. */
globalThis.labReload = () => { for (const w of devices.values()) w.webContents.reloadIgnoringCache() }

globalThis.labCloseDevices = () => { for (const w of devices.values()) w.close() }

app.whenReady().then(() => {
  if (process.env.LAB_PANEL === '0') return
  const a = screen.getPrimaryDisplay().workArea
  panel = new BrowserWindow({ x: a.x, y: a.y, width: 300, height: 600, title: 'Test lab', autoHideMenuBar: true, resizable: false, maximizable: false, backgroundColor: '#f6f6f7' })
  panel.loadURL(LAB_URL + '/lab')
  // Closing the panel closes the whole lab.
  panel.on('closed', () => app.quit())
})
app.on('window-all-closed', () => process.env.LAB_PANEL === '0' && app.quit())
// A picture of a device window (for checking the lab itself).
globalThis.labShot = async (name) => (await devices.get(name).webContents.capturePage()).toPNG().toString('base64')
// Run a line in the app inside a device (for checking the lab itself).
globalThis.labRun = (name, js) => devices.get(name).webContents.mainFrame.framesInSubtree.find((f) => f !== devices.get(name).webContents.mainFrame).executeJavaScript(js)
globalThis.labRunTop = (name, js) => devices.get(name).webContents.executeJavaScript(js)
