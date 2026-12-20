/*
 * The test lab: the app as a Windows laptop, an iPad and an iPhone on this PC, to click around in, with example data.
 * Your real clinic data is never touched: everything lives in windows/.lab-data/.
 *
 *   npm run lab            the iPad Air sideways; its switch turns it into the Windows laptop, the other iPad or an iPhone.
 *                          Live: every saved change (app screens and the simulator itself) shows at once.
 *   npm run lab -- iphone  start on another device (windows, ipad, ipad-13, iphone, iphone-max, all)
 *   npm run lab -- built   the built screens instead (builds first; add quick to use the last build)
 *   npm run lab -- panel   the old small window with a button per device
 *
 * The lab stops when the last device is closed. Windows = the real desktop app (Electron). iPad and iPhone
 * = a simulator window each (scripts/lab-sim/): the device drawn with its clock, camera and home bar, the same screens
 * inside at the device's size, talking to the iPhone engine (ios/engine/fake-native.mjs): the code the iPad really runs.
 * Log in as doctor / secret123.
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const APP = path.resolve(import.meta.dirname, '..')
const ROOT = path.resolve(APP, '..')
const LAB = path.join(APP, '.lab-data')
const RENDERER = path.join(APP, 'out/renderer')
const USER = { username: 'doctor', password: 'secret123' }
// Live by default (owner: "updates real time, no need to restart"): saved screen changes show at once. "built" = the built screens.
const live = !process.argv.includes('built')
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

// ---------- sync: a sync service on this PC (relay/, wrangler), so the devices share one clinic ----------
// The iPad/iPhone clinic is the first "laptop" (sync on); the Windows laptop joins it with an invitation, like a real
// second laptop. The service keeps its data in .lab-data/relay and always uses the same port (the clinics remember it).
const RELAY = path.join(ROOT, 'relay')
const SETUP = 'lab-setup'
const free = (p = 0) => new Promise((ok) => {
  const t = net.createServer().once('error', () => ok(0))
  t.listen(p, '127.0.0.1', () => { const n = t.address().port; t.close(() => ok(n)) })
})
const PORT_FILE = path.join(LAB, 'relay-port')
let relayPort = 0
if (fs.existsSync(PORT_FILE)) {
  // Its port in use = a lab is already open (its sync service): never a second one on the same data.
  relayPort = await free(Number(fs.readFileSync(PORT_FILE, 'utf8')))
  if (!relayPort) {
    console.log('The test lab is already open (or its sync service is still closing). Use the open one, or close it first.')
    process.exit(1)
  }
} else if (['windows', 'ios'].some((d) => fs.existsSync(path.join(LAB, d))) && path.basename(LAB) === '.lab-data' && LAB.startsWith(APP)) {
  // Example data from before the lab had sync: made again, with sync.
  for (const d of ['windows', 'ios', 'relay']) fs.rmSync(path.join(LAB, d), { recursive: true, force: true })
}
relayPort ||= await free()
fs.mkdirSync(LAB, { recursive: true })
fs.writeFileSync(PORT_FILE, String(relayPort))
const RELAY_URL = `http://127.0.0.1:${relayPort}`
let relay = null
function startRelay() {
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  relay = spawn(process.execPath, [path.join(RELAY, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', String(relayPort), '--ip', '127.0.0.1',
    '--var', 'SETUP_KEY:' + SETUP, '--persist-to', path.join(LAB, 'relay')], { cwd: RELAY, env, stdio: 'ignore' })
}
function stopRelay() {
  if (relay) spawnSync('taskkill', ['/pid', String(relay.pid), '/T', '/F'])
  relay = null
}
process.on('exit', stopRelay)
startRelay()
const relayUp = async () => {
  for (const t = Date.now(); Date.now() - t < 90000; await new Promise((r) => setTimeout(r, 300))) {
    if (await fetch(RELAY_URL).then(() => true, () => false)) return
  }
  throw new Error('the sync service did not start')
}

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
  await seedMore(ok, api, lang)
}

// Five of everything (owner: "add 5 from every thing to all options and see"): branches, services, products of every
// kind, patients from every source, sales in every payment method (one in USD, one with a discount, one half paid),
// appointments over the coming days and staff users. Every list, picker, chart and alert then has something in it.
const dayAt = (days, h) => {
  const d = new Date(Date.now() + days * 86_400_000)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${h}`
}
async function seedMore(ok, api, lang) {
  const ar = lang === 'ar'
  const id = (x) => x?.id ?? x
  // Branches: the main one, four more, and two test branches (owner asked).
  const branchIds = []
  for (const name of ar ? ['فرع المعادي', 'فرع الزمالك', 'فرع الشيخ زايد', 'فرع التجمع', 'فرع تجريبي 1', 'فرع تجريبي 2'] : ['Maadi', 'Zamalek', 'Sheikh Zayed', 'New Cairo', 'Test branch 1', 'Test branch 2']) {
    branchIds.push(id(await ok('branches:save', { name })))
  }
  // Services.
  const services = ar
    ? [['استشارة', 500], ['جلسة بوتوكس', 3000], ['بلازما PRP', 2500], ['ليزر إزالة الشعر', 1500], ['تقشير كيميائي', 1200]]
    : [['Consultation', 500], ['Botox session', 3000], ['PRP', 2500], ['Laser hair removal', 1500], ['Chemical peel', 1200]]
  for (const [name, price] of services) await ok('services:save', { name, price })
  // Products: every container and unit; one runs low, one expires soon.
  const products = [
    { name: 'Sculptra', brand: 'Galderma', unit: 'ml', container: 'vial', bottles_per_box: 2, units_per_box: 10, sell_price: 900, cost_price: 6000, min_stock_alert: 5, category: 'filler' },
    { name: 'Profhilo', brand: 'IBSA', unit: 'ml', container: 'syringe', bottles_per_box: 1, units_per_box: 2, sell_price: 4500, cost_price: 5000, min_stock_alert: 4, category: 'skin booster' },
    { name: 'Restylane Lyft', brand: 'Galderma', unit: 'ml', container: 'syringe', bottles_per_box: 1, units_per_box: 1, sell_price: 6000, cost_price: 3500, min_stock_alert: 2, category: 'filler' },
    { name: 'Vitamin C serum', brand: 'SkinCeuticals', unit: 'ml', container: 'bottle', bottles_per_box: 1, units_per_box: 30, sell_price: 60, cost_price: 1200, min_stock_alert: 10, category: 'skin care' },
    { name: ar ? 'كريم مخدر' : 'Numbing cream', brand: 'EMLA', unit: 'unit', container: '', bottles_per_box: 1, units_per_box: 1, sell_price: 250, cost_price: 120, min_stock_alert: 3, category: 'other' }
  ]
  const made = []
  for (const [i, p] of products.entries()) {
    const pid = id(await ok('products:create', { ...p, currency: 'EGP' }))
    made.push({ ...p, id: pid })
    // Boxes in the main branch, and some in two others.
    await ok('products:receive', { productId: pid, boxes: i === 2 ? 1 : 3, lotNumber: `LOT-${100 + i}`, expiryDate: i === 3 ? dayAt(20, '').trim() : '2029-12-31', supplier: ar ? 'المورد الطبي' : 'Medical Supply Co', costPerBox: p.cost_price, branchId: 1 })
    await ok('branches:addProducts', { branchId: branchIds[i % branchIds.length], productIds: [pid] })
    await ok('products:receive', { productId: pid, boxes: 2, lotNumber: `LOT-${200 + i}`, expiryDate: '2030-06-30', costPerBox: p.cost_price, branchId: branchIds[i % branchIds.length] })
  }
  // Patients: both genders, every age, from every source; one with allergies.
  const people = [
    ['هدى إبراهيم', '01055566677', 'female', '1990-04-12', 'instagram', null],
    ['Karim Adel', '01266677788', 'male', '1985-09-30', 'google', null],
    ['ليلى سمير', '01177788899', 'female', '1998-01-05', 'tiktok', ar ? 'حساسية من الليدوكايين' : 'Allergic to lidocaine'],
    ['Yasmin Fathy', '01088899900', 'female', '1979-07-21', 'friend', null],
    ['عمر خالد', '01599900011', 'male', '1993-11-02', 'doctor', null]
  ]
  const pats = []
  for (const [full_name, phone, gender, birth_date, how_heard, allergies] of people) {
    pats.push(id(await ok('patients:create', { full_name, phone, gender, birth_date, how_heard, allergies })))
  }
  // Sales over the last days: every payment method, one in USD, one with a discount, one half paid then paid later.
  const svc = await ok('services:list')
  const s = (n) => svc[n % svc.length]
  const sales = [
    { days: -6, method: 'card', items: [[s(1), 1]], discount: 0, paid: 'all' },
    { days: -4, method: 'transfer', items: [[s(2), 1], [made[0], 2]], discount: 300, paid: 'all' },
    { days: -2, method: 'wallet', items: [[s(3), 2]], discount: 0, paid: 'half' },
    { days: -1, method: 'cash', items: [[made[1], 2], [s(0), 1]], discount: 0, paid: 'all' },
    { days: 0, method: 'other', items: [[s(4), 1]], discount: 0, paid: 'all', currency: 'USD', price: 60 }
  ]
  for (const [n, x] of sales.entries()) {
    const items = x.items.map(([it, qty]) => it.unit
      ? { kind: 'product', productId: it.id, description: it.name, qty, unitPrice: x.price ?? it.sell_price }
      : { kind: 'service', serviceId: it.id, description: it.name, qty, unitPrice: x.price ?? it.price })
    const total = items.reduce((a, i) => a + i.qty * i.unitPrice, 0) - x.discount
    const r = await ok('invoices:create', {
      patientId: pats[n], date: dayAt(x.days, '12:00'), items, discount: x.discount, currency: x.currency,
      payment: { amount: x.paid === 'half' ? Math.round(total / 2) : total, method: x.method },
      areaTreated: ar ? 'الجبهة' : 'Forehead', nextFollowup: dayAt(14 + n, '').trim(), notes: n === 1 ? (ar ? 'متابعة بعد أسبوعين' : 'Check again in two weeks') : undefined,
      receiptLang: n % 2 ? 'en' : 'ar', emailDoctor: false
    })
    if (x.paid === 'half') await ok('invoices:addPayment', { invoiceId: r.invoiceId, amount: Math.round(total / 4), method: 'cash', lang, emailDoctor: false })
  }
  // Appointments over the coming days.
  for (const [n, p] of pats.entries()) {
    await api('appointments:save', { patient_id: p, start_at: dayAt(n === 0 ? 0 : n, ['10:00', '12:30', '16:00', '13:00', '18:30'][n]), duration_min: [30, 45, 60, 30, 15][n], type: services[n][0], status: 'scheduled', notes: null })
  }
  // Staff users: front desk, nurses, an accountant, one with stock rights.
  const staff = ar
    ? [['reception', 'الاستقبال'], ['nurse1', 'الممرضة منى'], ['nurse2', 'الممرضة سلمى'], ['accounts', 'المحاسب'], ['store', 'أمين المخزن']]
    : [['reception', 'Front desk'], ['nurse1', 'Nurse Mona'], ['nurse2', 'Nurse Salma'], ['accounts', 'Accountant'], ['store', 'Storekeeper']]
  for (const [n, [username, displayName]] of staff.entries()) {
    await api('users:create', { username, displayName, role: 'staff', password: USER.password, stock: n === 4 ? 3 : undefined, access: n === 3 ? ['invoices', 'receipts', 'reports'] : undefined })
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
    w.setBounds({ x: a.x + left, y: a.y + 40, width: a.width - left, height: a.height - 40 }) // room above for the lab's bar
  }, PANEL_W)
  app.on('close', () => { win = null; if (!sim) quit() })
  // The same switch as on the iPad and iPhone, so the laptop is one of the devices, not a window on its own.
  await page.exposeFunction('__labSwitch', async (name) => {
    if (name === 'windows') return
    await openDevice(name)
    await app.close().catch(() => {})
  })
  // The same bar as above the iPad and iPhone (device list, dark/light, close), on top of the laptop's window
  // (scripts/lab-sim/laptop-bar.html), moving with it.
  const list = [{ name: 'windows', label: 'Windows laptop' }, ...Object.entries(DEVICES).filter(([, o]) => !o.land).map(([n, o]) => ({ name: n, label: o.label }))]
  await page.exposeFunction('__labBarDo', async (what) => {
    if (what.switch) { await openDevice(what.switch); await app.close().catch(() => {}) }
  })
  await app.evaluate(({ BrowserWindow, ipcMain, app: a }, [file, list]) => {
    const w = BrowserWindow.getAllWindows()[0]
    const BAR = 40
    const bar = new BrowserWindow({ parent: w, frame: false, transparent: true, resizable: false, hasShadow: false, skipTaskbar: true,
      backgroundColor: '#00000000', focusable: true, webPreferences: { nodeIntegration: true, contextIsolation: false } })
    let h = BAR
    const place = () => { if (bar.isDestroyed()) return; const b = w.getBounds(); bar.setBounds({ x: b.x, y: b.y - BAR, width: b.width, height: h }) }
    place()
    bar.loadFile(file, { query: { list: JSON.stringify(list) } })
    w.on('move', place); w.on('resize', place)
    w.on('minimize', () => bar.hide()); w.on('restore', () => { bar.show(); place() })
    ipcMain.on('lab-bar', (_e, m) => {
      if (m.height) { h = m.height; place() }
      if (m.switch) w.webContents.executeJavaScript(`window.__labBarDo(${JSON.stringify({ switch: m.switch })})`)
      if (m.theme) w.webContents.executeJavaScript("localStorage.setItem('cm.color-scheme', localStorage.getItem('cm.color-scheme') === 'dark' ? 'light' : 'dark'); location.reload()")
      if (m.close) a.quit()
    })
  }, [path.join(APP, 'scripts/lab-sim/laptop-bar.html'), list])
  await page.waitForLoadState()
  if (fresh) {
    // A second laptop of the iPad's clinic: an invitation from there, then the same data here.
    if (!eng) await startIos()
    const call = async (c, p) => { const r = await page.evaluate(([c, p]) => window.api.invoke(c, p), [c, p]); if (!r.ok) throw new Error(`${c}: ${JSON.stringify(r)}`); return r.data }
    const inv = await eng.api('sync:invite', { user: 1, shared: true, password: USER.password })
    if (!inv.ok) throw new Error('sync:invite: ' + JSON.stringify(inv))
    await call('sync:join', { invite: inv.data.link, password: USER.password })
    // Its name in Settings > Laptops (not this PC's own name).
    const me = (await call('sync:devices')).rows.find((d) => d.me)
    if (me) await call('sync:rename', { id: me.id, name: lang === 'ar' ? 'لابتوب ويندوز' : 'Windows laptop' })
  }
  // Straight in, as the example doctor (log out in the app to see the login screen).
  await page.evaluate((u) => window.api.invoke('auth:login', u), USER).catch(() => {})
  await page.reload()
}

// ---------- iPad and iPhone: simulator windows, on the iPhone engine ----------
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const phone = { kind: 'iphone', ua: IPHONE, bezel: 14, radius: 55 }
const pad = { kind: 'ipad', ua: IPAD, bezel: 50, radius: 18 } // bezel: an iPad Air's ~9.7 mm black border (247.6 mm body, 227 mm screen), so the real size matches the one in your hand
// Each model upright, and the same name with -land sideways (the ↻ button switches). Sizes are Apple's points.
const MODELS = {
  ipad: { ...pad, model: 'ipad-11', label: 'iPad Air 11-inch', w: 820, h: 1180, insets: { top: 32, bottom: 20 } },
  'ipad-13': { ...pad, model: 'ipad-13', label: 'iPad Pro 13-inch', w: 1032, h: 1376, insets: { top: 32, bottom: 20 } },
  iphone: { ...phone, model: 'iphone', label: 'iPhone 17', w: 402, h: 874, insets: { top: 62, bottom: 34 } },
  'iphone-max': { ...phone, model: 'iphone-max', label: 'iPhone 17 Pro Max', w: 440, h: 956, insets: { top: 62, bottom: 34 } }
}
const DEVICES = {}
for (const [name, m] of Object.entries(MODELS)) {
  DEVICES[name] = { ...m, turn: name + '-land' }
  DEVICES[name + '-land'] = { ...m, label: m.label + ' sideways', land: true, w: m.h, h: m.w, turn: name,
    insets: m.kind === 'iphone' ? { top: 0, bottom: 21, left: 62, right: 62 } : m.insets }
}
const PANEL_W = 300
let lang = process.argv.includes('en') ? 'en' : 'ar'
let eng = null
function startIos() {
  const data = path.join(LAB, 'ios')
  const fresh = !fs.existsSync(data)
  fs.mkdirSync(data, { recursive: true })
  eng = startEngine(data, { reuse: true })
  eng.onEmit((event, json) => sim?.evaluate((_e, [e, j]) => globalThis.labEmit(e, j), [event, json]).catch(() => {}))
  if (!fresh) return Promise.resolve()
  return seed((c, p) => eng.api(c, p), lang).then(async () => {
    await relayUp()
    const r = await eng.api('sync:enable', { code: RELAY_URL + '/#' + SETUP, name: 'iPad', password: USER.password })
    if (!r.ok) throw new Error('sync:enable: ' + JSON.stringify(r))
  })
}

// The iPhone's own bridge (what Swift puts in the page), sending to the simulator instead of to Swift.
const BRIDGE = path.join(LAB, 'bridge.js')
const bridge = fs.readFileSync(path.join(ROOT, 'ios/app/Sources/ClinicManager/WebController.swift'), 'utf8')
  .match(/static let bridge = """\n([\s\S]*?)\n\s*"""/)[1]
  .replace('const post = (m) => window.webkit.messageHandlers.cm.postMessage(m);', 'const post = (m) => window.__cmLabPost(m);')

let sim = null
async function openDevice(name) {
  if (!sim) await startSim()
  if (!eng) await startIos()
  fs.mkdirSync(LAB, { recursive: true })
  fs.writeFileSync(BRIDGE, bridge)
  const url = devUrl ?? `http://127.0.0.1:${port}/index.html`
  const d = DEVICES[name]
  const models = [{ name: 'windows', label: 'Windows laptop' }, ...Object.entries(DEVICES).filter(([, o]) => !!o.land === !!d.land).map(([n, o]) => ({ name: n, label: o.label }))]
  await sim.evaluate((_e, spec) => globalThis.labOpen(spec), { ...d, name, url, lang, bridge: BRIDGE, models, login: USER })
}

async function reset() {
  await sim?.evaluate(() => globalThis.labCloseDevices()).catch(() => {})
  if (win) await win.app.close().catch(() => {})
  win = null
  eng?.stop()
  eng = null
  // Only the lab's own folder, inside this project.
  stopRelay()
  if (path.basename(LAB) === '.lab-data' && LAB.startsWith(APP)) {
    for (const d of ['windows', 'ios', 'relay']) fs.rmSync(path.join(LAB, d), { recursive: true, force: true })
  }
  startRelay()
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
${Object.entries(DEVICES).filter(([, d]) => !d.land).map(([k, d]) => `<button data-open="${k}">${d.label}</button>`).join('')}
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
    if (p === '/lab/api') {
      let body = ''
      for await (const c of req) body += c
      const { channel, payload } = JSON.parse(body)
      if (!eng) await startIos()
      const r = await eng.api(channel, payload ? JSON.parse(payload) : undefined)
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r))
    }
    // The Windows app: a picture, or run a bit of code in it (for checks).
    if (p === '/lab/shot/windows' && win) {
      await win.page.screenshot({ path: path.join(LAB, 'shot-windows.png') })
      return say('saved')
    }
    // The laptop's windows (app and bar): where they are, and a picture of the bar (checks).
    // A POST runs its body in the bar first (e.g. a click), to test the bar's buttons.
    if (p === '/lab/bar/windows' && win) {
      let js = ''
      if (req.method === 'POST') for await (const c of req) js += c
      const r = await win.app.evaluate(async ({ BrowserWindow }, js) => {
        const all = BrowserWindow.getAllWindows()
        const bar = all.find((w) => w.webContents.getURL().includes('laptop-bar'))
        if (bar && js) {
          await bar.webContents.executeJavaScript(js)
          await new Promise((ok) => setTimeout(ok, 400))
        }
        const png = bar ? (await bar.webContents.capturePage()).toPNG().toString('base64') : ''
        return { png, all: all.map((w) => ({ url: w.webContents.getURL().slice(-40), ...w.getBounds() })) }
      }, js)
      if (r.png) fs.writeFileSync(path.join(LAB, 'shot-laptop-bar.png'), Buffer.from(r.png, 'base64'))
      return say(JSON.stringify(r.all))
    }
    if (p === '/lab/hover/windows' && win && req.method === 'POST') {
      let sel = ''
      for await (const c of req) sel += c
      await win.page.hover(sel, { force: true })
      return say('hovered')
    }
    if (p === '/lab/run/windows' && win && req.method === 'POST') {
      let js = ''
      for await (const c of req) js += c
      return say(JSON.stringify(await win.page.evaluate(js)))
    }
    if (p.startsWith('/lab/shot/')) {
      const b64 = await sim.evaluate((_e, n) => globalThis.labShot(n), p.slice(10))
      fs.writeFileSync(path.join(LAB, `shot-${p.slice(10)}.png`), Buffer.from(b64, 'base64'))
      return say('saved')
    }
    if (p.startsWith('/lab/runtop/') && req.method === 'POST') {
      let js = ''
      for await (const c of req) js += c
      return say(JSON.stringify(await sim.evaluate((_e, [n, j]) => globalThis.labRunTop(n, j), [p.slice(12), js])))
    }
    if (p.startsWith('/lab/run/') && req.method === 'POST') {
      let js = ''
      for await (const c of req) js += c
      return say(JSON.stringify(await sim.evaluate((_e, [n, j]) => globalThis.labRun(n, j), [p.slice(9), js])))
    }
    if (p.startsWith('/lab/turn/')) {
      await openDevice(DEVICES[p.slice(10)].turn)
      return say('turned')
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

// The simulator: the lab panel and the devices, each a window of its own (its own profile folder, never the real app's).
// Devices named on the command line open at once, without the panel.
// One run is enough (owner): it opens one device, and the switch above it (or in the bar at the top of the laptop) turns it into
// any other. Without a name: the iPad Air sideways, like the clinic's own iPad. "panel" = the old window of buttons.
const named = process.argv.slice(2).flatMap((a) => (a === 'all' ? ['windows', 'ipad', 'iphone'] : a === 'windows' || DEVICES[a] ? [a] : []))
const panel = process.argv.includes('panel')
const wanted = named.length || panel ? named : ['ipad-land']
let watching = false
async function startSim() {
  const env = { ...process.env, LAB_URL: `http://127.0.0.1:${port}`, LAB_PROFILE: path.join(LAB, 'sim-profile'), LAB_PANEL: panel ? '1' : '0' }
  delete env.ELECTRON_RUN_AS_NODE
  sim = await electron.launch({ executablePath: path.join(APP, 'node_modules/electron/dist/electron.exe'), args: [path.join(APP, 'scripts/lab-sim/main.cjs')], env })
  sim.evaluate(() => (globalThis.labRotate = (name) => fetch(process.env.LAB_URL + '/lab/turn/' + name, { method: 'POST' })))
  // The panel closed, or (without the panel) the last device: the lab stops, unless the Windows app is still open.
  sim.on('close', () => { sim = null; if (panel || !win) quit() })
  // Live: a saved simulator file (keyboard, device frame) redraws every device at once.
  if (live && !watching) {
    watching = true
    let wait = null
    fs.watch(path.join(APP, 'scripts/lab-sim'), (_e, f) => {
      if (!/\.(js|html|cjs)$/.test(f ?? '') || f === 'main.cjs') return
      clearTimeout(wait)
      wait = setTimeout(() => sim?.evaluate(() => globalThis.labReload()).catch(() => {}), 150)
    })
  }
}
if (panel || wanted.some((d) => d !== 'windows')) await startSim()
for (const d of wanted) await (d === 'windows' ? openWindows() : openDevice(d))
async function quit() {
  if (win) await win.app.close().catch(() => {})
  eng?.stop()
  await dev?.close()
  process.exit(0)
}
console.log(panel ? `Test lab is open (lab at http://127.0.0.1:${port}/lab, data in ${LAB}). Close the "Test lab" window to stop.` : `Opened: ${wanted.join(', ')} (lab at http://127.0.0.1:${port}/lab, data in ${LAB}). Close them to stop.`)
