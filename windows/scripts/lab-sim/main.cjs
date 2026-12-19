/*
 * The test lab's simulator (started by scripts/lab.mjs, never on its own): the lab's control panel and each iPad/iPhone as
 * its own window, drawn as the device (body, camera, clock, home bar) with the app's screens inside. No browser bars.
 * The iPhone engine runs in lab.mjs; this window talks to it over the lab's local address (LAB_URL).
 */
const { app, BrowserWindow, ipcMain, screen } = require('electron')
const path = require('path')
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
globalThis.labOpen = (spec) => {
  const old = devices.get(spec.name)
  if (old) return old.focus()
  const a = screen.getPrimaryDisplay().workArea
  const W = spec.w + 2 * spec.bezel
  const H = spec.h + 2 * spec.bezel
  const scale = Math.min(1, (a.height - TOOLBAR - 16) / H, (a.width - 330) / W)
  const n = devices.size
  const w = new BrowserWindow({
    x: a.x + 310 + 28 * n, y: a.y + 8 + 24 * n,
    width: Math.ceil(W * scale), height: Math.ceil(H * scale) + TOOLBAR,
    frame: false, transparent: true, resizable: false, hasShadow: false, maximizable: false,
    title: spec.label, backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegrationInSubFrames: true, contextIsolation: false, sandbox: false
    }
  })
  specs.set(w.webContents.id, { ...spec, scale })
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
