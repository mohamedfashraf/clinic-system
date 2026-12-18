// Several laptops, for real: two (then three) copies of the built app and the real service code on Cloudflare's local
// runtime. Run `npm run build` and `npm install` in ../relay/ first, then: node scripts/smoke-sync.mjs <empty-dir> [en|ar]
import { _electron as electron } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import net from "node:net"

const APP = resolve(import.meta.dirname, '..')
const T = resolve(process.argv[2] ?? join(APP, '.smoke-data', 'sync'))
const lang = process.argv[3] ?? 'en'
// A port the computer says is free: Windows reserves whole ranges (8829-8928 here) for WSL/Hyper-V, so a guessed one can be refused.
const PORT = await new Promise((ok, no) => {
  const s = net.createServer().once("error", no)
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)) })
})
// RELAY_URL + SETUP_KEY_FILE: the same run against a deployed service (made-up data; a small empty clinic stays there).
const REAL = process.env.RELAY_URL
const URL_ = REAL ?? `http://127.0.0.1:${PORT}`
const KEY = REAL ? readFileSync(process.env.SETUP_KEY_FILE, 'utf8').trim() : 'test-setup'
const LATE = REAL ? 10000 : 3000
rmSync(T, { recursive: true, force: true })
mkdirSync(join(T, 'shots'), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const must = (c, m) => { if (!c) throw new Error(m) }
const until = async (fn, what, ms = 15000) => {
  const t = Date.now()
  for (;;) {
    const r = await fn()
    if (r) return Date.now() - t
    if (Date.now() - t > ms) throw new Error('timeout: ' + what)
    await sleep(100)
  }
}

let relay = null
const startRelay = async () => {
  if (REAL) {
    for (const x of apps) await x.app.evaluate(() => { if (globalThis.__fetch) globalThis.fetch = globalThis.__fetch })
    return
  }
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  relay = spawn(process.execPath, [join(APP, '../relay/node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--var', 'SETUP_KEY:test-setup', '--persist-to', join(T, 'relay')], { cwd: join(APP, '../relay'), env, stdio: 'ignore' })
  await until(() => fetch(URL_).then(() => true, () => false), 'service start', 60000)
}
const stopRelay = async () => {
  if (REAL) {
    // The internet goes away for the apps.
    for (const x of apps) await x.app.evaluate(() => { globalThis.__fetch ??= globalThis.fetch; globalThis.fetch = async () => { throw new Error('offline') } }).catch(() => {})
    return
  }
  if (relay) spawnSync('taskkill', ['/pid', String(relay.pid), '/T', '/F'])
  relay = null
  await sleep(800)
}

const exe = process.env.SMOKE_EXE ?? join(APP, 'node_modules/electron/dist/electron.exe')
const apps = new Set()
const start = async (name) => {
  const env = { ...process.env, CLINIC_DATA_DIR: join(T, name), OneDrive: '', OneDriveConsumer: '' }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ executablePath: exe, args: process.env.SMOKE_EXE ? [] : [APP], env })
  const page = await app.firstWindow()
  // It looks like the real app: a click by whoever is at the PC must not reach it (the test clicks another way).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setIgnoreMouseEvents(true)))
  page.on('pageerror', (e) => console.log('PAGE ERROR', name, e.message))
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.webContents.setBackgroundThrottling(false); b.unmaximize(); b.setContentSize(1280, 760) })
  await page.waitForTimeout(1200)
  if (lang === 'en') await page.getByText('EN', { exact: true }).click().catch(() => {})
  const raw = (c, p) => page.evaluate(([c, p]) => window.api.invoke(c, p), [c, p])
  const call = async (c, p) => { const r = await raw(c, p); if (!r.ok) throw new Error(`${name} ${c}: ${r.error} ${JSON.stringify(r.params ?? r.message ?? '')}`); return r.data }
  const shot = async (n) => { await page.waitForTimeout(600); const b = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')); writeFileSync(join(T, 'shots', `${n}.png`), Buffer.from(b, 'base64')) }
  const o = { name, app, page, raw, call, shot, end: async () => { apps.delete(o); await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await sleep(800) }, kill: async () => { apps.delete(o); spawnSync('taskkill', ['/pid', String(app.process().pid), '/T', '/F']); await sleep(1500) } }
  apps.add(o)
  return o
}
const login = async (a, u = 'doctor', p = 'secret123') => { await a.call('auth:login', { username: u, password: p }); await a.page.reload(); await a.page.waitForTimeout(800) }
const names = async (a) => (await a.call('patients:search', { q: '', limit: 500 })).rows.map((r) => r.full_name).sort().join()
const state = async (a) => (await a.call('sync:status')).state
const online = (a) => until(async () => { const s = await a.call('sync:status'); return s.state === 'online' && s.waiting === 0 }, a.name + ' online', 30000)
const patient = (a, n) => a.call('patients:create', { full_name: n, phone: '01011112222' })
const facts = async (a) => {
  const pr = await a.call('products:list', { includeInactive: true })
  const pts = (await a.call('patients:search', { q: '', limit: 500 })).rows.sort((x, y) => x.id - y.id)
  const inv = (await a.call('invoices:list', { limit: 500 })).rows.sort((x, y) => x.id - y.id)
  return JSON.stringify([pr, pts, inv, await Promise.all(pr.map((p) => a.call('products:batches', p.id)))], (k, v) => (k === 'file_path' ? undefined : v))
}
/** The admin makes an invitation; the new PC uses it and is logged in (shared = everyone can log in there). */
const joinIt = async (a, name, user = 1, shared = true, password = 'secret123') => {
  must((await a.raw('sync:invite', { user, shared, password: 'nope' })).error === 'wrong_password', 'invited with a wrong password')
  const { link } = await a.call('sync:invite', { user, shared, password: 'secret123' })
  const b = await start(name)
  must((await b.raw('sync:join', { invite: link, password: 'wrong-one' })).error === 'sync_wrong_password', 'joined with a wrong password')
  must(!(await b.call('app:status')).isSetup, 'data after a wrong password')
  const r = await b.raw('sync:join', { invite: 'Hello! ' + link, password })
  must(r.ok, 'join ' + r.error)
  await b.page.reload()
  await b.page.waitForTimeout(800)
  return b
}
const step = (s) => console.log('▶', s)

try {
  await startRelay()
  step('turn on, with the screen')
  let a = await start('A')
  await a.call('auth:setup', { clinicName: 'Dr Ashraf Clinics', clinicNameAr: '', language: lang, displayName: 'Dr Ashraf', username: 'doctor', password: 'secret123' })
  await a.page.reload()
  await a.page.waitForTimeout(800)
  const pid = await patient(a, 'Mona')
  const f = await a.call('products:create', { name: 'Filler', category: 'filler', unit: 'ml', units_per_box: 2, sell_price: 1000, cost_price: 900, min_stock_alert: 0 })
  await a.call('products:receive', { productId: f, boxes: 2 })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  writeFileSync(join(T, 'a.png'), png)
  const picks = (x) => x.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, join(T, 'a.png'))
  await picks(a)
  const [photo] = await a.call('photos:add', { patientId: pid, kind: 'before' })
  must((await a.raw('sync:enable', { code: URL_ + '/#wrong', name: 'x', password: 'secret123' })).error === 'sync_setup_key', 'a wrong setup key was accepted')
  must((await a.raw('sync:enable', { code: URL_ + '/#' + KEY, name: 'x', password: 'nope' })).error === 'wrong_password', 'a wrong password was accepted')
  must((await a.raw('sync:enable', { code: 'http://example.com/#x', name: 'x', password: 'secret123' })).error === 'sync_https_only', 'http was accepted')
  await a.page.evaluate(() => (location.hash = '#/settings?tab=laptops'))
  await a.page.waitForTimeout(900)
  await a.shot('01-turn-on-code')
  must((await a.raw('sync:enable', { name: 'x', password: 'secret123' })).error === 'sync_bad_setup', 'turned on without a code')
  must(!(await a.call('sync:status')).ready, 'ready without a code')
  // The setup code is on this PC: only the password is left, and the screen never gets the code.
  writeFileSync(join(T, 'A', 'sync-setup.txt'), URL_ + '/#' + KEY)
  const st = await a.call('sync:status')
  must(st.ready && !JSON.stringify(st).includes(KEY), 'ready')
  await a.page.reload()
  await a.page.waitForTimeout(1500)
  await a.shot('01-turn-on')
  const inp = a.page.locator('.laptops-on input')
  for (const [i, v] of ['Reception', 'secret123'].entries()) await inp.nth(i).fill(v)
  await a.page.locator('.laptops-on button[type=submit]').click()
  await online(a)
  await a.page.waitForTimeout(800)
  await a.shot('02-on')

  step('join, with the screens')
  let b = await start('B')
  await b.shot('03-first-screen')
  await a.page.getByRole('button', { name: /^(Invite|دعوة)$/ }).click()
  const modal = a.page.locator('.mantine-Modal-content')
  await modal.locator('input.mantine-Select-input').click()
  await a.page.locator('.mantine-Select-option:visible').first().click()
  await modal.locator('.mantine-Switch-track').click()
  await modal.locator('input[type=password]').fill('secret123')
  await a.shot('04-invite')
  await modal.locator('button[type=submit]').click()
  await a.page.locator('.join-code').last().waitFor({ timeout: 30000 })
  const link = await a.page.locator('.join-code').last().innerText()
  must(/\/j\/[0-9a-f]{32}#[0-9a-f]{32}$/.test(link), 'invitation on screen ' + link.length)
  await a.shot('04b-invitation')
  await a.page.keyboard.press('Escape')
  await a.page.waitForTimeout(600)
  await a.shot('04c-waiting')
  // The person copies the whole message: the new PC finds the invitation by itself, only the password is left.
  await b.app.evaluate(({ clipboard }, l) => clipboard.writeText('Please join us:\n' + l + '\nThanks'), link)
  await b.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const bi = b.page.locator('.mantine-Card-root input:visible')
  await until(async () => (await bi.first().inputValue()) === link, 'the copied invitation is found', 10000)
  must(await bi.nth(1).evaluate((e) => e === document.activeElement), 'the password is not ready to type')
  await b.app.evaluate(({ clipboard }) => clipboard.clear())
  await bi.nth(1).fill('secret123')
  await b.shot('05-join')
  await b.page.locator('.mantine-Card-root button[type=submit]').click()
  await until(async () => (await b.call('app:status')).user?.username === 'doctor', 'joined and logged in', 40000)
  await b.page.waitForTimeout(1200)
  await b.shot('06-joined')
  await a.shot('07-added')
  await online(b)
  must((await names(b)) === 'Mona', 'the data did not arrive')
  await until(async () => (await b.raw('photos:get', photo)).data === 'data:image/png;base64,' + png.toString('base64'), 'photo on B', 40000)
  must((await b.raw('sync:join', { invite: link, password: 'secret123' })).error === 'already_setup', 'a set-up laptop can join')

  step('who is connected, live')
  const dev = async (x, l) => (await x.call('sync:devices')).rows.find((d) => d.letter === l)
  const doctor = (await a.call('users:list'))[0].id
  const tc = await until(async () => { const d = await dev(a, 'B'); return d.connected && d.user === doctor && d.version }, 'A sees B connected', 20000)
  await until(async () => (await dev(b, 'A')).connected && (await dev(b, 'A')).user === doctor, 'B sees A connected', 20000)
  await b.call('auth:logout')
  const tl = await until(async () => !(await dev(a, 'B')).connected, 'A sees that B left', 20000)
  console.log('   connected after', tc + ' ms, left after', tl + ' ms')
  await a.page.evaluate(() => (location.hash = '#/settings?tab=laptops'))
  await a.page.waitForTimeout(1500)
  await a.shot('07b-left')
  await login(b)
  await until(async () => (await dev(a, 'B')).userName === 'Dr Ashraf', 'the name of who is on B', 20000)
  // B's login is the last one, and A knows it.
  const lastB = (await b.call('users:list'))[0].last_login
  await until(async () => (await a.call('users:list'))[0].last_login === lastB, "B's login time on A", 20000)
  await a.page.locator('.sync-badge').first().click()
  await a.page.locator('.who-row').nth(1).waitFor()
  await a.page.waitForTimeout(400)
  await a.shot('07d-who-is-online')
  await a.page.keyboard.press('Escape')
  await a.page.evaluate(() => (location.hash = '#/settings?tab=users'))
  await a.page.reload()
  await a.page.waitForTimeout(1500)
  await a.shot('07e-users-online')
  await a.page.evaluate(() => (location.hash = '#/settings?tab=laptops'))
  await a.page.reload()
  await a.page.waitForTimeout(1500)
  await until(async () => /Connected now: 2|متصل الآن: 2/.test(await a.page.locator('body').innerText()), 'the open screen updates by itself', 20000)
  await a.shot('07c-connected')
  step('live, both directions')
  await patient(a, 'From A')
  const t1 = await until(async () => (await names(b)).includes('From A'), 'A to B')
  const inv = await b.call('invoices:create', { patientId: pid, items: [{ kind: 'product', productId: f, qty: 1, unitPrice: 1000 }], discount: 0, payment: { amount: 600, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
  must(inv.number === 'B-1', 'number ' + inv.number)
  const t2 = await until(async () => (await a.call('invoices:list', {})).rows.some((r) => r.number === 'B-1'), 'B to A')
  console.log('   A to B', t1 + ' ms, B to A', t2 + ' ms')
  must(t1 < LATE && t2 < LATE, 'too slow')
  // Clinic settings changed on B show on A's open Settings screen, without logging in again (missed before 1.6.1).
  await a.page.evaluate(() => (location.hash = '#/settings?tab=clinic'))
  await a.page.waitForSelector('input')
  await b.call('settings:save', { clinicPhone: '01005432002' })
  const t3 = await until(() => a.page.evaluate(() => [...document.querySelectorAll('input')].some((i) => i.value === '01005432002')), 'settings B to A on the screen')
  console.log('   settings on the screen', t3 + ' ms')
  // Settings > Laptops: both say they have the same data once everything arrived.
  const t4 = await until(async () => { const d = await a.call('sync:devices'); return d.check === 'same' && d.rows.some((r) => r.check === 'same') }, 'same data A', 20000)
  await until(async () => (await b.call('sync:devices')).check === 'same', 'same data B', 20000)
  console.log('   same data shown after', t4 + ' ms')
  await a.page.evaluate(() => (location.hash = '#/settings?tab=laptops'))
  await a.page.waitForSelector('.same-data[data-check=same]', { timeout: 20000 })
  await a.shot('07b-same-data')
  // The receipt made on B opens on A (its PDF is made there).
  await until(async () => (await a.call('receipts:list', {})).rows.length > 0, 'receipt row')
  const rec = (await a.call('receipts:list', {})).rows[0]
  must((await a.call('receipts:html', rec.id)).includes('B-0001'), 'receipt of B on A')
  await a.app.evaluate(({ shell }) => { shell.openPath = async () => '' })
  await a.call('receipts:open', rec.id)
  const pdfs = (d) => existsSync(d) ? readdirSync(d, { recursive: true }).filter((x) => String(x).endsWith('.pdf')).map(String) : []
  must(pdfs(join(T, 'A', 'documents')).some((x) => x.includes('receipt-B-0001')), 'PDF of B on A')

  step('offline: both keep working; back online: everything merges, problems are shown')
  await stopRelay()
  for (const x of [a, b]) {
    await x.call('sync:now')
    await until(async () => (await state(x)) === 'offline', x.name + ' offline', 70000)
    await x.page.evaluate(() => (location.hash = '#/'))
  }
  await a.page.evaluate(() => (location.hash = '#/settings?tab=laptops'))
  await a.page.waitForTimeout(1200)
  must((await a.call('sync:devices')).rows.every((d) => !d.connected), 'offline, but shown as connected')
  await a.shot('08a-offline-laptops')
  await b.shot('08-offline')
  for (const x of [a, b]) {
    await patient(x, 'Offline ' + x.name)
    await x.call('invoices:create', { patientId: pid, items: [{ kind: 'product', productId: f, qty: 3, unitPrice: 1000 }], discount: 0, payment: { amount: 0, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
    await x.call('invoices:addPayment', { invoiceId: inv.invoiceId, amount: 400, method: 'cash', lang: 'en', emailDoctor: false })
  }
  must((await b.call('sync:status')).waiting > 0, 'nothing is waiting')
  // A power cut while offline: nothing is lost.
  await b.kill()
  b = await start('B')
  await login(b)
  must((await names(b)).includes('Offline B'), 'lost after a power cut')
  await startRelay()
  for (const x of [a, b]) await x.call('sync:now')
  await until(async () => (await names(a)).includes('Offline B') && (await names(b)).includes('Offline A'), 'merge', 60000).catch(async (e) => { console.log('   A', JSON.stringify(await a.call('sync:status')), 'B', JSON.stringify(await b.call('sync:status'))); throw e })
  for (const x of [a, b]) await online(x)
  await sleep(1000)
  must((await facts(a)) === (await facts(b)), 'A and B differ')
  const at = (await a.call('reports:dashboard', {})).attention
  must(at.minus.length === 1 && at.minus[0].qty === -3 && at.overpaid.length === 1 && at.overpaid[0].over === 400, 'attention ' + JSON.stringify(at))
  await a.page.reload()
  await a.page.waitForTimeout(1200)
  await a.shot('09-attention')
  await a.page.locator('.sync-badge').click()
  await a.shot('10-badge-open')

  step('a user changed on one laptop')
  await a.call('users:create', { username: 'lina', displayName: 'Lina', role: 'staff', access: ['patients'], password: 'secret789' })
  await until(async () => { const r = await b.raw('users:list'); return r.ok && r.data.some((u) => u.username === 'lina') }, 'user on B')
  await sleep(1500)
  await login(b, 'lina', 'secret789')
  must((await b.raw('invoices:list', {})).error === 'forbidden', 'custom access is not enforced on B')
  must((await b.raw('sync:invite', {})).error === 'forbidden' && (await b.raw('sync:block', {})).error === 'forbidden', 'staff can manage laptops')
  await online(b)
  const lina = (await a.call('users:list')).find((u) => u.username === 'lina')
  await a.call('users:update', { id: lina.id, active: false })
  await until(async () => (await b.call('app:status')).user === null, 'logged out on B')
  must((await b.raw('auth:login', { username: 'lina', password: 'secret789' })).error === 'account_disabled', 'a disabled user can log in on B')
  await login(b)
  await online(b)

  step('a used or cancelled invitation gives nothing; a laptop for one person only')
  const e = await start('E')
  must((await e.raw('sync:join', { invite: link, password: 'secret123' })).error === 'sync_invite_over', 'a used invitation works')
  const gone = await a.call('sync:invite', { user: 1, shared: false, password: 'secret123' })
  await a.call('sync:block', { id: (await a.call('sync:devices')).rows.find((d) => d.pending).id, password: 'secret123' })
  must((await e.raw('sync:join', { invite: gone.link, password: 'secret123' })).error === 'sync_invite_over', 'a cancelled invitation works')
  must(!(await e.call('app:status')).isSetup, 'a refused laptop has data')
  await a.call('users:create', { username: 'nour', displayName: 'Nour', role: 'staff', password: 'nourpass1' })
  const nour = (await a.call('users:list')).find((u) => u.username === 'nour')
  const old = await a.call('sync:invite', { user: nour.id, shared: false, password: 'secret123' })
  await a.call('users:resetPassword', { id: nour.id, password: 'nourpass2' })
  await until(async () => !(await a.call('sync:devices')).rows.some((d) => d.pending), 'a new password cancels the invitation', 20000)
  must((await e.raw('sync:join', { invite: old.link, password: 'nourpass1' })).error === 'sync_invite_over', 'an invitation with the old password works')
  await e.end()
  const g = await joinIt(a, 'G', nour.id, false, 'nourpass2')
  must((await g.raw('auth:login', { username: 'doctor', password: 'secret123' })).error === 'invalid_credentials', "the doctor's password works on Nour's laptop")
  must((await g.call('app:status')).user?.username === 'nour', 'Nour is not logged in')
  await online(g)
  must((await names(g)).includes('Mona'), 'data on Nour laptop')
  await a.page.evaluate(() => (location.hash = '#/settings?tab=laptops'))
  await a.page.waitForTimeout(1500)
  await a.shot('10b-who')
  must((await g.raw('audit:list', {})).error === 'forbidden', 'audit')
  await g.end()
  await a.page.evaluate(() => (location.hash = '#/'))
  await a.page.waitForTimeout(500)
  await a.page.evaluate(() => (location.hash = '#/settings?tab=audit'))
  await a.page.waitForTimeout(1200)
  await a.shot('10c-activity')

  step('third laptop; block it')
  const c = await joinIt(a, 'C')
  await login(c)
  await online(c)
  await patient(c, 'Made on C')
  await until(async () => (await names(b)).includes('Made on C'), 'C to B', 20000)
  await a.page.evaluate(() => (location.hash = '#/settings?tab=laptops'))
  await a.page.waitForTimeout(1200)
  await a.shot('11-laptops')
  const list = await a.call('sync:devices')
  const shown = list.rows.filter((d) => !d.blocked)
  must(shown.map((d) => d.letter).join('') === 'ABEF', 'letters ' + shown.map((d) => d.letter).join(''))
  await a.call('sync:block', { id: shown[3].id, password: 'secret123' })
  await until(async () => (await c.call('sync:status')).reason === 'blocked', 'C is blocked', 45000)
  await c.page.evaluate(() => (location.hash = '#/'))
  await c.shot('12-blocked')
  await patient(a, 'After block')
  await until(async () => (await names(b)).includes('After block'), 'A to B after the block', 20000)
  await patient(c, 'From a thief')
  await sleep(2500)
  must(!(await names(c)).includes('After block') && !(await names(a)).includes('From a thief'), 'the blocked laptop still exchanges data')
  await c.end()

  step('restore a backup for everyone')
  await a.call('backup:runNow')
  const bk = (await a.call('backup:listAuto'))[0]
  await patient(a, 'After the backup')
  await until(async () => (await names(b)).includes('After the backup'), 'before restore', 20000)
  await a.app.evaluate(({ app }) => { app.relaunch = () => {} })
  await b.app.evaluate(({ app }) => { app.relaunch = () => {} })
  await a.call('backup:restoreAuto', { path: bk.path, password: 'secret123' })
  apps.delete(a)
  await sleep(2500)
  a = await start('A')
  await login(a)
  await sleep(6000) // B takes it and closes itself
  apps.delete(b)
  await b.app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  await sleep(1000)
  b = await start('B')
  await login(b)
  await online(a)
  await online(b)
  must(!(await names(a)).includes('After the backup') && (await names(a)) === (await names(b)), 'restore: ' + (await names(a)) + ' | ' + (await names(b)))
  await patient(b, 'After restore')
  await until(async () => (await names(a)).includes('After restore'), 'sync after restore', 20000)
  must((await facts(a)) === (await facts(b)), 'A and B differ after the restore')

  step('a daily backup on a new PC is not a twin')
  const d = await start('D')
  const r = await d.call('backup:restoreDailyFresh', { file: (await b.call('backup:listAuto'))[0].path, username: 'doctor', password: 'secret123' })
  must(!r.byCode, 'restore on D')
  await login(d)
  const ds = await d.call('sync:status')
  must(!ds.on && ds.reason === 'detached', 'D ' + JSON.stringify(ds))
  await d.end()

  if (!REAL) {
  step('nothing readable on the service')
  await stopRelay()
  const blob = readdirSync(join(T, 'relay'), { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => readFileSync(join(x.parentPath, x.name)))
  for (const t of ['Mona', 'Offline A', '01011112222', 'Reception', 'Doctor home', 'secret123', 'Filler']) must(!blob.some((x) => x.includes(Buffer.from(t))), 'readable on the service: ' + t)
  must(blob.length > 0, 'no service files found')
  }
  console.log('SYNC SMOKE OK')
} catch (e) {
  console.log('SYNC SMOKE FAILED:', e.message)
  for (const x of apps) await x.shot('zz-' + x.name).catch(() => {})
  process.exitCode = 1
} finally {
  for (const x of [...apps]) await x.end()
  await stopRelay()
}
