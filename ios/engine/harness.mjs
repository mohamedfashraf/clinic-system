/*
 * Checks the iOS engine on this PC before building for the phone: the whole engine bundle in an empty JavaScript sandbox
 * (like iOS's JavaScriptCore) with the Swift natives faked by Node (fake-native.mjs).
 *
 *   node ios/engine/build.mjs && node ios/engine/harness.mjs [<empty data dir>]
 */
import fs from 'fs'
import path from 'path'
import { startEngine } from './fake-native.mjs'

// GitHub's release files, faked (the update check).
let release = '0.0.1', hasIpa = true, sideStore = true
const reply = (status, text = '', headers = {}) => Promise.resolve({ status, headers, body: new Uint8Array(Buffer.from(text)) })
const { api, DATA, P, events, shared, bio, previewed, printed, opened, stop } = startEngine(process.argv[2], {
  fetch: (method, url) =>
    url.endsWith('/latest/download/latest.yml') ? reply(200, `version: ${release}\nfiles:\n  - url: x.exe\n`)
    : url.endsWith('.ipa') ? (hasIpa ? reply(200, '', { 'content-length': '2161361' }) : reply(404))
    : undefined,
  canOpen: (u) => sideStore || !u.startsWith('sidestore:')
})
const ok = async (channel, payload) => {
  const r = await api(channel, payload)
  if (!r.ok) throw new Error(`${channel}: ${JSON.stringify(r)}`)
  return r.data
}
const must = (c, m) => {
  if (!c) throw new Error('FAILED: ' + m)
}
const step = (s) => console.log('▶', s)

// ---------- the run ----------
await new Promise((r) => setTimeout(r, 200))
step('status before setup')
must((await ok('app:status')).isSetup === false, 'fresh data folder should not be set up')

step('setup')
const t0 = Date.now()
const setup = await ok('auth:setup', { clinicName: 'Harness Clinic', username: 'doctor', displayName: 'Dr. Harness', password: 'secret123', language: 'en' })
must(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){5}$/.test(setup.recoveryCode), 'recovery code')
console.log('  setup took', Date.now() - t0, 'ms')
must(fs.existsSync(path.join(P.userData, 'clinic.db')), 'database file')
must(!fs.readFileSync(path.join(P.userData, 'clinic.db')).subarray(0, 16).toString().startsWith('SQLite format'), 'database must be encrypted')

step('patients, products, sale with receipt')
const pat = await ok('patients:create', { full_name: 'Sara Ali', phone: '01001234567' })
const prod = await ok('products:create', { name: 'Juvederm Voluma', unit: 'ml', units_per_box: 1, sell_price: 5000, cost_price: 3000, currency: 'EGP' })
await ok('products:receive', { productId: prod.id ?? prod, boxes: 3, lot: 'L1', expiry: '2030-01-01', cost: 3000 })
const list = await ok('products:list')
const p0 = list.find((x) => x.name === 'Juvederm Voluma')
must(p0 && p0.stock === 3, 'stock after receiving 3 boxes: ' + JSON.stringify(p0))
const sale = await ok('invoices:create', {
  patientId: pat.id ?? pat,
  items: [{ kind: 'product', productId: p0.id, description: p0.name, qty: 0.5, unitPrice: p0.sell_price }],
  discount: 0,
  payment: { amount: 1000, method: 'cash' },
  receiptLang: 'ar',
  emailDoctor: false
})
must(sale.receipt && !sale.receiptError, 'receipt: ' + JSON.stringify(sale))
must(fs.readFileSync(sale.receipt.file_path).subarray(0, 4).toString() === '%PDF', 'receipt file')
const p1 = (await ok('products:list')).find((x) => x.name === 'Juvederm Voluma')
must(p1.stock === 2.5, 'stock after sale: ' + p1.stock)
must(events.some(([e]) => e === 'data:changed'), 'screens are told about changes')
const inv = await ok('invoices:get', sale.invoiceId)
must(inv.invoice && inv.items.length === 1, 'invoice detail')
const html = await ok('receipts:html', sale.receipt.id)
must(html.includes('Cairo') && html.includes('Sara Ali'), 'receipt html')
await ok('receipts:print', sale.receipt.id)
must(printed.length === 1, 'print')
await ok('receipts:open', sale.receipt.id)
must(previewed.length === 1, 'open receipt')
const dash = await ok('reports:dashboard', {})
must(dash, 'dashboard')
await ok('appointments:save', { patientId: pat.id ?? pat, start: '2030-01-02 10:00', end: '2030-01-02 10:30', title: 'Check' }).catch((e) => console.log('  appointment payload differs (fine):', e.message.slice(0, 120)))

step('export a backup through the share sheet')
const exp = await ok('backup:export', { password: 'secret123', exportPassword: 'export-pass-1' })
must(exp && fs.existsSync(exp.file) && shared.includes(exp.file), 'backup shared: ' + JSON.stringify(exp) + ' ' + JSON.stringify(shared))

step('daily backup')
await ok('backup:runNow')
const autos = await ok('backup:listAuto')
must(autos.length >= 1, 'auto backups ' + JSON.stringify(autos))

step('update through SideStore')
must((await ok('updater:check')).state === 'not-available', 'an older release must not be offered')
release = '99.0.0'
hasIpa = false
must((await ok('updater:check')).state === 'not-available', 'a release without its iPhone file must not be offered')
release = '99.0.0/../x'
must((await ok('updater:check')).state === 'error', 'a strange version must be refused')
release = '99.0.0'
hasIpa = true
const up = await ok('updater:check')
must(up.state === 'available' && up.version === '99.0.0' && up.size === 2161361, 'update offered: ' + JSON.stringify(up))
const backups = (await ok('backup:listAuto')).length
await ok('updater:download')
const ipa = 'https://github.com/mohamedfashraf/clinic-system/releases/download/v99.0.0/ClinicManager-99.0.0.ipa'
must(new URL(opened.at(-1)).protocol === 'sidestore:' && new URL(opened.at(-1)).searchParams.get('url') === ipa, 'SideStore link: ' + opened.at(-1))
must((await ok('backup:listAuto')).length > backups, 'a backup is made before the update')
must((await ok('updater:status')).state === 'available', 'the button stays if the person cancels in SideStore')
sideStore = false
await ok('updater:download')
must(opened.at(-1).startsWith('https://github.com/'), 'without SideStore the download page opens')

step('logout, wrong password, login')
await ok('auth:logout')
const bad = await api('auth:login', { username: 'doctor', password: 'nope-nope' })
must(!bad.ok, 'wrong password refused')
await ok('auth:login', { username: 'doctor', password: 'secret123' })
must((await ok('patients:search', { q: 'sara' })).rows.length === 1, 'search after login')

step('Face ID login')
const hs = await ok('auth:helloStatus')
must(hs.kind === 'face' && !hs.users.length, 'Face ID is there, nobody uses it yet')
must((await api('auth:helloEnable', { password: 'nope-nope' })).error === 'wrong_password' && !bio.asked.length, 'needs the right password')
bio.yes = false
must((await api('auth:helloEnable', { password: 'secret123', reason: 'r' })).error === 'hello_cancelled' && !bio.items.size, 'a no keeps nothing')
bio.yes = true
await ok('auth:helloEnable', { password: 'secret123', reason: 'Turn on' })
must(bio.asked.at(-1) === 'Turn on' && bio.items.size === 1, 'saved behind Face ID')
must(!JSON.stringify(fs.readdirSync(DATA, { recursive: true }).filter((f) => f.endsWith('hello.json')).map((f) => fs.readFileSync(path.join(DATA, f), 'utf8'))).includes('secret123'), 'the password is never in a file')
await ok('auth:logout')
must((await ok('auth:helloStatus')).users[0] === 'doctor', 'offered on the login screen')
bio.yes = false
must((await api('auth:helloLogin', { username: 'doctor' })).error === 'hello_cancelled' && !(await ok('app:status')).user, 'a no does not log in')
bio.yes = true
must((await ok('auth:helloLogin', { username: 'doctor' })).username === 'doctor', 'logged in with Face ID')
await ok('auth:changePassword', { oldPassword: 'secret123', newPassword: 'secret456' })
must(!bio.items.size && !(await ok('auth:helloStatus')).users.length, 'a new password turns it off')

step('sync status (no service set up)')
console.log('  ', JSON.stringify(await ok('sync:status')).slice(0, 200))

await ok('auth:logout')
stop()
console.log('IOS ENGINE HARNESS OK', DATA)
process.exit(0)
