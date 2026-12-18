/*
 * The test lab: the app as a Windows laptop, an iPad and an iPhone on this PC, to click around in, with example data.
 * Your real clinic data is never touched: everything lives in windows/.lab-data/.
 *
 *   npm run lab            build the screens, then open the lab
 *   npm run lab -- quick   skip the build (the screens of the last build)
 *   npm run lab -- live    live: every saved change to the screens shows at once on every open device
 *
 * A small "Test lab" window opens with a button per device. Windows = the real desktop app (Electron). iPad and iPhone
 * = the same screens in Edge at the device's size, with the room for the clock and the home bar, talking to the iPhone
 * engine (ios/engine/fake-native.mjs): the code the iPad really runs. Log in as doctor / secret123.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { _electron as electron, chromium } from 'playwright-core'

const APP = path.resolve(import.meta.dirname, '..')
const ROOT = path.resolve(APP, '..')
const LAB = path.join(APP, '.lab-data')
const RENDERER = path.join(APP, 'out/renderer')
const USER = { username: 'doctor', password: 'secret123' }
const live = process.argv.includes('live')
const quick = process.argv.includes('quick') || (live && fs.existsSync(path.join(APP, 'out/main')))

const run = (cmd, args, cwd) => {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: true, env })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`)
}
if (!quick || !fs.existsSync(RENDERER)) {
  console.log('Building the screens...')
  run('npm', ['run', 'build'], APP)
}
run('node', [path.join(ROOT, 'ios/engine/build.mjs')], ROOT)
// Live: the screens come from a dev server that redraws them the moment a file is saved (only the screens: a change to
// the engine, src/main, needs the lab started again).
let devUrl = null
let dev = null
if (live) {
  const { createServer } = await import('vite')
  const react = (await import('@vitejs/plugin-react')).default
  dev = await createServer({
    configFile: false,
    root: path.join(APP, 'src/renderer'),
    define: { __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)) },
    resolve: { alias: { '@shared': path.join(APP, 'src/shared'), '@renderer': path.join(APP, 'src/renderer/src') } },
    plugins: [react()],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    clearScreen: false,
    logLevel: 'warn'
  })
  await dev.listen()
  devUrl = `http://127.0.0.1:${dev.httpServer.address().port}/`
  console.log('Live screens at ' + devUrl)
}
process.on('SIGINT', () => process.exit(0))

const { startEngine } = await import('file:///' + path.join(ROOT, 'ios/engine/fake-native.mjs').replace(/\\/g, '/'))

// ---------- example data, the same on every device ----------
const today = (h) => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${h}`
}
async function seed(api, lang) {
  const ok = async (c, p) => {
    const r = await api(c, p)
    if (!r.ok) throw new Error(`${c}: ${JSON.stringify(r)}`)
    return r.data
  }
  await ok('auth:setup', { clinicName: lang === 'ar' ? 'عيادة التجميل' : 'Beauty Clinic', username: USER.username, displayName: lang === 'ar' ? 'د. أحمد' : 'Dr Ahmed', password: USER.password, language: lang })
  const sara = await ok('patients:create', { full_name: 'سارة علي', phone: '01001234567' })
  const mona = await ok('patients:create', { full_name: 'Mona Hassan', phone: '01112223334' })
  await ok('patients:create', { full_name: 'نور محمد', phone: '01223334445' })
  const filler = await ok('products:create', { name: 'Juvederm Voluma', unit: 'ml', units_per_box: 1, sell_price: 5000, cost_price: 3000, currency: 'EGP' })
  await ok('products:receive', { productId: filler.id ?? filler, boxes: 4, lot: 'L1', expiry: '2030-01-01', cost: 3000 })
  const botox = await ok('products:create', { name: 'Botox', unit: 'unit', units_per_box: 100, container: 'bottle', sell_price: 60, cost_price: 3000 })
  await ok('products:receive', { productId: botox.id ?? botox, boxes: 2, lot: 'B7', expiry: '2029-06-01', cost: 3000 })
  const p0 = (await ok('products:list')).find((x) => x.name === 'Juvederm Voluma')
  await ok('invoices:create', {
    patientId: sara.id ?? sara, items: [{ kind: 'product', productId: p0.id, description: p0.name, qty: 1, unitPrice: 5000 }],
    discount: 0, payment: { amount: 3000, method: 'cash' }, receiptLang: lang, emailDoctor: false
  })
  for (const [p, h] of [[sara, '11:00'], [mona, '14:30']]) {
    await api('appointments:save', { patient_id: p.id ?? p, start_at: today(h), duration_min: 30, type: null, status: 'scheduled', notes: null })
  }
}

// ---------- Windows: the real desktop app ----------
let win = null
async function openWindows() {
  if (win) return win.page.bringToFront()
  const data = path.join(LAB, 'windows')
  const fresh = !fs.existsSync(data)
  fs.mkdirSync(data, { recursive: true })
  const env = { ...process.env, CLINIC_DATA_DIR: data, ...(devUrl && { ELECTRON_RENDERER_URL: devUrl }) }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ executablePath: path.join(APP, 'node_modules/electron/dist/electron.exe'), args: [APP], env })
  const page = await app.firstWindow()
  win = { app, page }
  // Beside the lab window, filling the rest of the screen.
  await app.evaluate(({ screen, BrowserWindow }, left) => {
    const a = screen.getPrimaryDisplay().workArea
    const w = BrowserWindow.getAllWindows()[0]
    w.unmaximize()
    w.setBounds({ x: a.x + left, y: a.y, width: a.width - left, height: a.height })
  }, PANEL_W)
  app.on('close', () => (win = null))
  await page.waitForLoadState()
  if (fresh) {
    await seed((c, p) => page.evaluate(([c, p]) => window.api.invoke(c, p), [c, p]), lang)
    await page.reload()
  }
}

// ---------- iPad and iPhone: the screens in Edge, on the iPhone engine ----------
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const DEVICES = {
  ipad: { label: 'iPad upright', size: [820, 1180], ua: IPAD, insets: { top: 32, bottom: 20 } },
  'ipad-land': { label: 'iPad sideways', size: [1180, 820], ua: IPAD, insets: { top: 32, bottom: 20 } },
  iphone: { label: 'iPhone', size: [393, 852], ua: IPHONE, insets: { top: 59, bottom: 34 } },
  'iphone-land': { label: 'iPhone sideways', size: [852, 393], ua: IPHONE, insets: { top: 0, bottom: 21 } }
}
let lang = process.argv.includes('en') ? 'en' : 'ar'
let eng = null
const open = new Map()
function startIos() {
  const data = path.join(LAB, 'ios')
  const fresh = !fs.existsSync(data)
  fs.mkdirSync(data, { recursive: true })
  eng = startEngine(data, { reuse: true })
  eng.onEmit((event, json) => {
    for (const { page } of open.values()) page.evaluate(([e, j]) => window.__cmEmit && window.__cmEmit(e, JSON.parse(j)), [event, json]).catch(() => {})
  })
  return fresh ? seed((c, p) => eng.api(c, p), lang) : Promise.resolve()
}

const bridge = fs.readFileSync(path.join(ROOT, 'ios/app/Sources/ClinicManager/WebController.swift'), 'utf8')
  .match(/static let bridge = """\n([\s\S]*?)\n\s*"""/)[1]
  .replace('const post = (m) => window.webkit.messageHandlers.cm.postMessage(m);', 'const post = (m) => (m.look ? void (window.__look = m.look) : window.__cmHostInvoke(m.channel, m.payload));')

let browser = null
async function edge() {
  if (!browser) {
    browser = await chromium.launch({ channel: 'msedge', headless: false, args: ['--hide-crash-restore-bubble'] })
    browser.on('disconnected', () => process.exit(0))
  }
  return browser
}
// How much a device is shrunk so it fits on this screen (an upright iPad is taller than most laptop screens).
let screenH = 860
let screenW = 1280
const PANEL_W = 300
async function openDevice(name) {
  const d = DEVICES[name]
  if (open.has(name)) return open.get(name).page.bringToFront()
  if (!eng) await startIos()
  const ctx = await (await edge()).newContext({ viewport: null, userAgent: d.ua, locale: lang, hasTouch: true })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  const [w, h] = d.size
  const scale = Math.min(1, (screenH - 100) / (h + 88), (screenW - PANEL_W - 40) / (w + 16))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true, scale })
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: d.insets }).catch(() => {})
  const { windowId } = await cdp.send('Browser.getWindowForTarget')
  // Beside the lab window; each new device a little further along, so none hides another completely.
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: PANEL_W + 30 * open.size, top: 30 * open.size, width: Math.round(w * scale) + 16, height: Math.round(h * scale) + 88 } })
  await page.exposeFunction('__cmHostInvoke', (c, p) => eng.api(c, p ? JSON.parse(p) : undefined).then((r) => JSON.stringify(r)))
  await page.addInitScript(bridge)
  // iOS scrollbars float over the page and take no room.
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '::-webkit-scrollbar{display:none!important}' }))))
  await page.addInitScript((l) => localStorage.getItem('cm.lang') || localStorage.setItem('cm.lang', l), lang)
  // The window title says which device it is.
  await page.addInitScript((t) => addEventListener('DOMContentLoaded', () => new MutationObserver(() => document.title.startsWith(t) || (document.title = `${t} · ${document.title}`)).observe(document.querySelector('title'), { childList: true })), d.label)
  page.on('pageerror', (e) => console.error(`[${d.label}] page error:`, e.message))
  page.on('close', () => open.delete(name))
  await page.goto(devUrl ?? `http://127.0.0.1:${port}/index.html`)
  open.set(name, { page, ctx })
}

async function reset() {
  for (const { ctx } of open.values()) await ctx.close().catch(() => {})
  open.clear()
  if (win) await win.app.close().catch(() => {})
  win = null
  eng?.stop()
  eng = null
  // Only the lab's own folder, inside this project.
  if (path.basename(LAB) === '.lab-data' && LAB.startsWith(APP)) fs.rmSync(LAB, { recursive: true, force: true })
}

// ---------- the lab window ----------
const PANEL = () => `<!doctype html><html><head><meta charset="utf-8"><title>Test lab</title><style>
body{font:14px system-ui,sans-serif;margin:0;padding:18px;background:#f6f6f7;color:#18181b}
h1{font-size:17px;font-weight:600;margin:0 0 4px} p{margin:0 0 14px;color:#71717a;font-size:12.5px;line-height:1.5}
button{display:block;width:100%;height:40px;margin:0 0 8px;border:1px solid #d4d4d8;border-radius:12px;background:#fff;font:inherit;font-weight:500;cursor:pointer;text-align:start;padding:0 14px}
button:hover{background:#f4f4f5} .main{background:#111;color:#fff;border-color:#111} .main:hover{background:#27272a}
.row{display:flex;gap:8px} .row button{flex:1;text-align:center} hr{border:0;border-top:1px solid #e4e4e7;margin:12px 0}
code{background:#e4e4e7;border-radius:6px;padding:1px 6px} #msg{min-height:18px;font-size:12.5px;color:#52525b}
</style></head><body>
<h1>Test lab${live ? ' · live' : ''}</h1>
<p>Example data only: your real clinic data is never touched.<br>${live ? 'Live: a saved change shows at once.<br>' : ''}Log in as <code>${USER.username}</code> / <code>${USER.password}</code></p>
<button class="main" data-open="windows">Windows laptop</button>
${Object.entries(DEVICES).map(([k, d]) => `<button data-open="${k}">${d.label}</button>`).join('')}
<hr><p>Example data starts in:</p>
<div class="row"><button data-lang="ar">عربي</button><button data-lang="en">English</button></div>
<button data-reset>Start again with fresh example data</button>
<div id="msg"></div>
<script>
const msg = (t) => (document.getElementById('msg').textContent = t)
const go = (u) => { msg('...'); fetch(u, { method: 'POST' }).then((r) => r.text()).then(msg) }
document.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => go('/lab/open/' + b.dataset.open)))
document.querySelectorAll('[data-lang]').forEach((b) => (b.onclick = () => go('/lab/lang/' + b.dataset.lang)))
document.querySelector('[data-reset]').onclick = () => confirm('Close every device and start again with fresh example data?') && go('/lab/reset')
</script></body></html>`

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = http.createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const say = (t) => res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(t)
  try {
    if (p === '/lab' || p === '/lab/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PANEL())
    if (p.startsWith('/lab/open/')) {
      const name = p.slice(10)
      if (name === 'windows') await openWindows()
      else if (DEVICES[name]) await openDevice(name)
      else return say('No such device')
      return say(`${name === 'windows' ? 'Windows laptop' : DEVICES[name].label} is open`)
    }
    if (p.startsWith('/lab/lang/')) {
      lang = p.endsWith('en') ? 'en' : 'ar'
      return say(`Fresh example data will start in ${lang === 'ar' ? 'Arabic' : 'English'} (press "Start again"). Each device also has its own language button.`)
    }
    if (p === '/lab/quit') {
      say('Closing the lab')
      return quit()
    }
    if (p === '/lab/reset') {
      await reset()
      return say('Fresh example data: open a device again')
    }
    const f = path.join(RENDERER, p === '/' ? 'index.html' : p)
    if (!f.startsWith(RENDERER) || !fs.existsSync(f)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f))
  } catch (e) {
    console.error(e)
    say('Something went wrong: ' + e.message)
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port

const b = await edge()
const ctx = await b.newContext({ viewport: null })
const panel = await ctx.newPage()
const cdp = await ctx.newCDPSession(panel)
const { windowId } = await cdp.send('Browser.getWindowForTarget')
await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: 0, top: 0, width: PANEL_W, height: 560 } })
;[screenW, screenH] = await panel.evaluate(() => [screen.availWidth, screen.availHeight])
await panel.goto(`http://127.0.0.1:${port}/lab`)
const quit = async () => {
  // Closing the lab window closes every device.
  for (const { ctx } of open.values()) await ctx.close().catch(() => {})
  if (win) await win.app.close().catch(() => {})
  eng?.stop()
  await browser.close().catch(() => {})
  await dev?.close()
  process.exit(0)
}
panel.on('close', quit)
console.log(`Test lab is open at http://127.0.0.1:${port}/lab (data in ${LAB}). Close the "Test lab" window to stop.`)
