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
  .replace('const post = (m) => window.webkit.messageHandlers.cm.postMessage(m);', 'const post = (m) => (m.look ? void (window.__look = m.look) : window.__cmHostInvoke(m.channel, m.payload));')

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const pages = []
async function open(name, viewport, ua, insets) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: ua, locale: LANG })
  const page = await ctx.newPage()
  // The room the clock/battery and the home bar take, as on the real device.
  await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets })
  await page.exposeFunction('__cmHostInvoke', (c, p) => eng.api(c, p ? JSON.parse(p) : undefined).then((r) => JSON.stringify(r)))
  await page.addInitScript(bridge)
  // iOS scrollbars float over the page and take no room; Edge's would push everything aside on the pictures.
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '::-webkit-scrollbar{display:none!important}' }))))
  await page.addInitScript((l) => localStorage.setItem('cm.lang', l), LANG)
  if (process.env.DARK) await page.addInitScript(() => localStorage.setItem('cm.color-scheme', 'dark'))
  page.on('pageerror', (e) => console.error(`[${name} page error]`, e.message))
  page.on('console', (m) => m.type() === 'error' && console.error(`[${name} console]`, m.text()))
  await page.goto(URL_)
  pages.push({ name, page, insets })
  return page
}
eng.onEmit((event, json) => {
  for (const { page } of pages) page.evaluate(([e, j]) => window.__cmEmit && window.__cmEmit(e, JSON.parse(j)), [event, json]).catch(() => {})
})

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const devices = [
  ['iphone', { width: 393, height: 852 }, IPHONE, { top: 59, bottom: 34 }],
  ['iphone-land', { width: 734, height: 393 }, IPHONE, { top: 0, bottom: 21 }],
  ['ipad', { width: 820, height: 1180 }, IPAD, { top: 32, bottom: 20 }],
  ['ipad-land', { width: 1180, height: 820 }, IPAD, { top: 32, bottom: 20 }]
]

const shot = async (page, name) => {
  await page.waitForTimeout(700)
  await page.screenshot({ path: path.join(SHOTS, name + '.png') })
  // Nothing to read or tap sits under the clock/battery (or a button under the home bar).
  const { insets } = pages.find((p) => p.page === page)
  const under = await page.evaluate(({ top, bottom }) => [...document.querySelectorAll('button, input, a, h1, h2, h3, .auth-head svg')].filter((e) => {
    const b = e.getBoundingClientRect()
    if (!b.width || !b.height || ((!top || b.top >= top - 1) && b.bottom <= innerHeight - (bottom ? 8 : 0) + 1)) return false
    const at = document.elementFromPoint(b.left + b.width / 2, b.top < top - 1 ? Math.max(b.top + 1, 1) : Math.min(b.bottom - 1, innerHeight - 1))
    return at && (at === e || e.contains(at)) && !(b.bottom > innerHeight - 8 && e.closest('.page-scroll, .mantine-Modal-body, .mantine-Drawer-content, .auth-screen'))
  }).map((e) => e.tagName + ' ' + (e.textContent || e.className.baseVal || e.className).slice(0, 40)), insets)
  if (under.length) throw new Error(`${name}: under the clock or the home bar: ${under.join(' | ')}`)
}

// First screen (setup) on every size.
for (const [name, vp, ua, insets] of devices) {
  const page = await open(name, vp, ua, insets)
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

const routes = [['02-dashboard', '#/'], ['03-patients', '#/patients'], ['04-sale', '#/new'], ['05-inventory', '#/inventory'], ['06-invoices', '#/invoices'], ['07-appointments', '#/appointments'], ['08-settings', '#/settings'], ['18-patient', '#/patients/' + (pat.id ?? pat)], ['19-insights', '#/reports'], ['20-receipts', '#/receipts'], ['21-log', '#/settings?tab=audit']]
for (const { name, page } of pages) {
  await page.reload()
  await page.waitForTimeout(1200)
  for (const [n, r] of routes) {
    await page.evaluate((h) => (location.hash = h), r)
    await shot(page, `${name}-${n}`)
    // The page area ends exactly where the tab bar starts.
    const gap = await page.evaluate(() => { const f = document.querySelector('.mantine-AppShell-footer'); return f ? f.getBoundingClientRect().top - document.querySelector('.page-scroll').getBoundingClientRect().bottom : 0 })
    if (Math.abs(gap) > 1) throw new Error(`${name} ${n}: the page and the tab bar overlap or leave a gap (${gap})`)
    // Lists end inside their card: nothing (a button, an amount) is cut off at the edge.
    const cut = await page.evaluate(() => [...document.querySelectorAll('.page-scroll table')].flatMap((tb) => {
      const c = tb.closest('.mantine-Card-root')?.getBoundingClientRect()
      return c ? [...tb.querySelectorAll('td, td button')].map((e) => e.getBoundingClientRect()).filter((b) => b.width && (b.left < c.left - 2 || b.right > c.right + 2)) : []
    }).length)
    if (cut) throw new Error(`${name} ${n}: ${cut} cells or buttons are cut off at the edge of the list`)
  }
  // A sale line: the price can be typed, and every box of the row is inside the screen.
  await page.evaluate(() => (location.hash = '#/new'))
  await page.getByPlaceholder(LANG === 'ar' ? 'إضافة منتج' : 'Add a product').click()
  await page.getByRole('option', { name: /Juvederm/ }).click()
  await page.locator('.sale-num input').last().fill('5500')
  await page.locator('.sale-default').scrollIntoViewIfNeeded()
  const boxes = await page.evaluate(() => {
    const card = document.querySelector('.sale-lines').getBoundingClientRect()
    return [...document.querySelectorAll('.sale-line > *')].map((e) => e.getBoundingClientRect()).map((r) => ({ w: r.width, in: r.left >= card.left - 1 && r.right <= card.right + 1 }))
  })
  if (boxes.some((b) => !b.in || b.w < 24) || boxes[0].w < 120) throw new Error(`${name}: the sale row does not fit: ${JSON.stringify(boxes)}`)
  await shot(page, `${name}-04b-sale-line`)
  // The payment bar: every field and Save inside the screen (on a phone it ran off the side as one row).
  await page.locator('.checkout').scrollIntoViewIfNeeded()
  const out = await page.evaluate(() => [...document.querySelectorAll('.checkout .co-total, .checkout .co-field, .checkout .co-save')].map((e) => e.getBoundingClientRect()).filter((r) => r.left < -1 || r.right > innerWidth + 1).length)
  if (out) throw new Error(`${name}: ${out} parts of the payment bar are off the screen`)
  await shot(page, `${name}-04c-sale-pay`)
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
  await page.evaluate(() => (location.hash = '#/appointments?new=1'))
  await page.locator('.time-pick').waitFor()
  await shot(page, `${name}-10b-appointment`)
}

for (const { name, page } of pages) {
  // Branches: the product with its boxes, the branches, choosing products for one, users.
  // The side panel slides in, and the colour told to Swift dims with the page: it never takes the panel's colour.
  await page.evaluate(() => (location.hash = '#/inventory'))
  await page.waitForTimeout(900)
  const before = await page.evaluate(() => window.__look)
  const moved = await page.evaluate((id) => new Promise((done) => {
    const at = []
    const t0 = performance.now()
    location.hash = '#/inventory?product=' + id
    const frame = () => {
      const p = document.querySelector('.mantine-Drawer-content')
      if (p) at.push(Math.round(p.getBoundingClientRect().left))
      if (performance.now() - t0 < 900) requestAnimationFrame(frame)
      else done(new Set(at).size)
    }
    frame()
  }), p0.id)
  const during = await page.evaluate(() => ({ look: window.__look, panel: getComputedStyle(document.querySelector('.mantine-Drawer-content')).backgroundColor, wide: document.querySelector('.mantine-Drawer-content').offsetWidth >= innerWidth - 1 }))
  await shot(page, `${name}-14-product`)
  await page.evaluate(() => (location.hash = '#/inventory'))
  await page.waitForTimeout(900)
  const after = await page.evaluate(() => window.__look)
  console.log(name, 'sides:', before.bottom, '->', during.look.bottom, during.look.dim, '->', after.bottom, '| panel', during.panel, during.wide ? '(full width)' : '', '| positions while sliding', moved)
  if (moved < 4) throw new Error(name + ': the panel does not slide')
  if (!during.look.dim || after.dim || after.bottom !== before.bottom) throw new Error(name + ': the sides did not dim and come back')
  if (!during.wide && during.look.bottom === during.panel) throw new Error(name + ": the sides took the panel's colour")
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
    await page.evaluate(() => (location.hash = '#/reports'))
    await page.waitForTimeout(800)
    await page.locator('.tabbar .tab').last().tap()
    await page.waitForTimeout(400)
    await shot(page, `${name}-13b-more`)
    await page.keyboard.press('Escape')
  }
}

// The login screen, on every device (they share one engine: log out only once the rest is done), with Face ID turned on.
await ok('auth:helloEnable', { password: 'secret123', reason: 'r' })
await ok('auth:logout')
for (const { name, page } of pages) {
  await page.reload()
  await page.waitForTimeout(1200)
  if (!(await page.locator('.hello-login').isVisible())) throw new Error(`${name}: no Face ID button on the login`)
  await shot(page, `${name}-11-login`)
  // With the keyboard open the whole form stays in the room above it, also clear of the clock.
  const kb = { iphone: 336, 'iphone-land': 209, ipad: 400, 'ipad-land': 420 }[name]
  const fits = await page.evaluate((h) => {
    document.querySelector('input[type=password]').focus()
    const pinned = window.__cmKeyboard(h)
    const b = document.querySelector('.auth-card button[type=submit]').getBoundingClientRect(), f = document.activeElement.getBoundingClientRect()
    return { pinned, bottom: b.bottom, field: [f.top, f.bottom], room: innerHeight - h }
  }, kb)
  if (!fits.pinned || fits.field[0] < 0 || fits.field[1] > fits.room || (name !== 'iphone-land' && fits.bottom > fits.room)) throw new Error(`${name}: login does not fit above the keyboard: ${JSON.stringify(fits)}`)
  await shot(page, `${name}-11b-login-keyboard`)
  await page.evaluate(() => window.__cmKeyboard(0))
}

console.log('shots in', SHOTS)
await browser.close()
server.close()
eng.stop()
process.exit(0)
