/*
 * The iPhone/iPad screens on this PC: the built screens (windows/out/renderer) in Edge at phone and tablet sizes, talking to
 * the iOS engine (fake-native.mjs) through the same window.api bridge the app injects. For checking layouts without a Mac.
 *
 *   node ios/engine/build.mjs && node ios/engine/preview.mjs <empty data dir> [shots dir] [ar|en]
 */
import fs from 'fs'
import http from 'http'
import path from 'path'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'
import { startEngine } from './fake-native.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '../../windows/package.json'))
const { chromium } = require('playwright-core')
const RENDERER = path.join(here, '../../windows/out/renderer')
const SHOTS = path.resolve(process.argv[3] ?? path.join(here, '../build/shots'))
const LANG = process.argv[4] ?? 'ar'
fs.mkdirSync(SHOTS, { recursive: true })

// A newer release is pretended, so the update button is on the pictures.
const reply = (status, text = '') => Promise.resolve({ status, headers: {}, body: new Uint8Array(Buffer.from(text)) })
const eng = startEngine(process.argv[2], {
  fetch: (method, url) => (url.endsWith('/latest.yml') ? reply(200, 'version: 9.9.9\n') : url.endsWith('.ipa') ? reply(200) : undefined)
})
const ok = async (c, p) => {
  const r = await eng.api(c, p)
  if (!r.ok) throw new Error(`${c}: ${JSON.stringify(r)}`)
  return r.data
}

// ---------- serve the screens ----------
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const f = path.join(RENDERER, p === '/' ? 'index.html' : p)
  if (!f.startsWith(RENDERER) || !fs.existsSync(f)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const URL_ = `http://127.0.0.1:${server.address().port}/index.html`

// The bridge of WebController.swift, with the host call swapped for Playwright's.
const bridge = fs.readFileSync(path.join(here, '../app/Sources/ClinicManager/WebController.swift'), 'utf8')
  .match(/static let bridge = """\n([\s\S]*?)\n\s*"""/)[1]
  .replace('const post = (m) => window.webkit.messageHandlers.cm.postMessage(m);', 'const post = (m) => window.__cmHostInvoke(m.channel, m.payload);')

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const pages = []
async function open(name, viewport, ua) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: ua, locale: LANG })
  const page = await ctx.newPage()
  await page.exposeFunction('__cmHostInvoke', (c, p) => eng.api(c, p).then((r) => JSON.stringify(r)))
  await page.addInitScript(bridge)
  page.on('pageerror', (e) => console.error(`[${name} page error]`, e.message))
  page.on('console', (m) => m.type() === 'error' && console.error(`[${name} console]`, m.text()))
  await page.goto(URL_)
  pages.push({ name, page })
  return page
}
eng.onEmit((event, json) => {
  for (const { page } of pages) page.evaluate(([e, j]) => window.__cmEmit && window.__cmEmit(e, JSON.parse(j)), [event, json]).catch(() => {})
})

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const devices = [
  ['iphone', { width: 393, height: 759 }, IPHONE],
  ['iphone-land', { width: 734, height: 372 }, IPHONE],
  ['ipad', { width: 820, height: 1180 }, IPAD],
  ['ipad-land', { width: 1180, height: 820 }, IPAD]
]

const shot = async (page, name) => {
  await page.waitForTimeout(700)
  await page.screenshot({ path: path.join(SHOTS, name + '.png') })
}

// First screen (setup) on every size.
for (const [name, vp, ua] of devices) {
  const page = await open(name, vp, ua)
  await page.waitForTimeout(1500)
  await shot(page, `${name}-01-setup`)
}

// A clinic with some data, then the main pages.
await ok('auth:setup', { clinicName: 'عيادة التجميل', username: 'doctor', displayName: 'د. أحمد', password: 'secret123', language: LANG })
const pat = await ok('patients:create', { full_name: 'سارة علي', phone: '01001234567' })
await ok('patients:create', { full_name: 'Mona Hassan', phone: '01112223334' })
const prod = await ok('products:create', { name: 'Juvederm Voluma', unit: 'ml', units_per_box: 1, sell_price: 5000, cost_price: 3000, currency: 'EGP' })
await ok('products:receive', { productId: prod.id ?? prod, boxes: 3, lot: 'L1', expiry: '2030-01-01', cost: 3000 })
const p0 = (await ok('products:list')).find((x) => x.name === 'Juvederm Voluma')
await ok('invoices:create', {
  patientId: pat.id ?? pat, items: [{ kind: 'product', productId: p0.id, description: p0.name, qty: 1, unitPrice: 5000 }],
  discount: 0, payment: { amount: 3000, method: 'cash' }, receiptLang: LANG, emailDoctor: false
})

// A second branch, so its choices are on the pictures.
const br = await ok('branches:save', { name: LANG === 'ar' ? 'فرع زايد' : 'Zayed' })
await ok('products:receive', { productId: p0.id, boxes: 2, branchId: br })
await ok('products:create', { name: 'Botox', unit: 'unit', units_per_box: 100, container: 'bottle', sell_price: 60, cost_price: 3000 })

const routes = [['02-dashboard', '#/'], ['03-patients', '#/patients'], ['04-sale', '#/new'], ['05-inventory', '#/inventory'], ['06-invoices', '#/invoices'], ['07-appointments', '#/appointments'], ['08-settings', '#/settings']]
for (const { name, page } of pages) {
  await page.reload()
  await page.waitForTimeout(1200)
  for (const [n, r] of routes) {
    await page.evaluate((h) => (location.hash = h), r)
    await shot(page, `${name}-${n}`)
  }
  // A pop-up (new patient) and a help ⓘ: sheet style and tap help on phones.
  await page.evaluate(() => (location.hash = '#/patients'))
  await page.waitForTimeout(500)
  await page.locator('main button').first().click()
  await page.waitForTimeout(600)
  await shot(page, `${name}-09-popup`)
  const help = page.locator('.mantine-Modal-content .help-tap, .mantine-Modal-content .lucide-info').first()
  if (await help.count()) {
    await help.click()
    await page.waitForTimeout(400)
    await shot(page, `${name}-10-help`)
  }
}

for (const { name, page } of pages) {
  // Branches: the product with its boxes, the branches, choosing products for one, users.
  await page.evaluate((id) => (location.hash = '#/inventory?product=' + id), p0.id)
  await page.waitForTimeout(700)
  await shot(page, `${name}-14-product`)
  await page.evaluate(() => (location.hash = '#/'))
  await page.waitForTimeout(300)
  await page.evaluate(() => (location.hash = '#/inventory?tab=branches'))
  await page.waitForTimeout(500)
  await shot(page, `${name}-15-branches`)
  await page.locator('tr.clickable-row').last().click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: /إضافة من منتجاتي|Add from my products/ }).first().click()
  await page.waitForTimeout(400)
  await shot(page, `${name}-16-choose-products`)
  await page.keyboard.press('Escape')
  await page.evaluate(() => (location.hash = '#/settings?tab=users'))
  await page.waitForTimeout(700)
  await shot(page, `${name}-17-users`)
  await page.evaluate(() => (location.hash = '#/'))
  await page.waitForTimeout(300)
  // Settings > About with the update button; on the iPhone also the user menu.
  await page.evaluate(() => window.api.invoke('updater:check'))
  await page.evaluate(() => (location.hash = '#/settings?tab=updates'))
  await page.waitForTimeout(900)
  await shot(page, `${name}-12-about`)
  if (name === 'iphone') {
    await page.locator('.mantine-AppShell-header .mantine-Avatar-root').tap()
    await page.waitForTimeout(400)
    await shot(page, `${name}-13-user-menu`)
    await page.keyboard.press('Escape')
  }
}

// The login screen, on every device (they share one engine: log out only once the rest is done).
await ok('auth:logout')
for (const { name, page } of pages) {
  await page.reload()
  await page.waitForTimeout(1200)
  await shot(page, `${name}-11-login`)
}

console.log('shots in', SHOTS)
await browser.close()
server.close()
eng.stop()
process.exit(0)
