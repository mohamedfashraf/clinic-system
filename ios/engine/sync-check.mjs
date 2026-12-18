/*
 * An iPad joins a clinic: two engines through the iOS stand-ins (fake-native.mjs) and a local sync service (relay/, wrangler).
 * Laptop A sets up the clinic and invites; iPad B joins with the invitation and password; changes go both ways.
 *
 *   node ios/engine/build.mjs && node ios/engine/sync-check.mjs
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import net from "net"
import { spawn, spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { startEngine } from './fake-native.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const RELAY = path.join(here, '../../relay')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ios-sync-'))
// A port the computer says is free: Windows reserves whole ranges (8829-8928 here) for WSL/Hyper-V, so a guessed one can be refused.
const PORT = await new Promise((ok, no) => {
  const s = net.createServer().once("error", no)
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)) })
})
const URL_ = `http://127.0.0.1:${PORT}`
const must = (c, m) => {
  if (!c) throw new Error('FAILED: ' + m)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, what, ms = 30000) {
  const end = Date.now() + ms
  for (;;) {
    if (await fn()) return
    if (Date.now() > end) throw new Error('timed out: ' + what)
    await sleep(300)
  }
}

const relay = spawn(process.execPath, [path.join(RELAY, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--var', 'SETUP_KEY:test-setup', '--persist-to', path.join(T, 'relay')], { cwd: RELAY, stdio: 'ignore' })
const stopRelay = () => spawnSync('taskkill', ['/pid', String(relay.pid), '/T', '/F'])
process.on('exit', stopRelay)
await until(() => fetch(URL_ + '/').then(() => true, () => false), 'sync service', 60000)

const mk = (name) => {
  const e = startEngine(path.join(T, name))
  const call = async (c, p) => {
    const r = await e.api(c, p)
    if (!r.ok) throw new Error(`${name} ${c}: ${JSON.stringify(r)}`)
    return r.data
  }
  return { ...e, name, call }
}
const names = async (x) => (await x.call('patients:search', { q: '', limit: 500 })).rows.map((r) => r.full_name).sort().join()
const online = (x) => until(async () => {
  const s = await x.call('sync:status')
  return s.state === 'online' && s.waiting === 0
}, x.name + ' online')

console.log('▶ laptop A: clinic and sync')
const A = mk('laptopA')
await A.call('auth:setup', { clinicName: 'Dr Ashraf Clinics', language: 'en', displayName: 'Dr Ashraf', username: 'doctor', password: 'secret123' })
await A.call('patients:create', { full_name: 'Patient From Laptop', phone: '01000000001' })
await A.call('sync:enable', { code: URL_ + '/#test-setup', name: 'Front desk', password: 'secret123' })
await online(A)

console.log('▶ A invites, the iPad joins')
const { link } = await A.call('sync:invite', { user: 1, shared: true, password: 'secret123' })
must(link.includes('#'), 'invitation link')
const B = mk('ipad')
const bad = await B.api('sync:join', { invite: link, password: 'wrong-one' })
must(!bad.ok && bad.error === 'sync_wrong_password', 'wrong password: ' + JSON.stringify(bad))
const t0 = Date.now()
const j = await B.call('sync:join', { invite: 'Hello! ' + link, password: 'secret123' })
console.log('  joined', j.clinicName, 'in', Date.now() - t0, 'ms')
must((await B.call('app:status')).user, 'the iPad is logged in after joining')
must((await names(B)).includes('Patient From Laptop'), 'the iPad has the laptop\'s patients')
await online(B)

console.log('▶ changes both ways')
await B.call('patients:create', { full_name: 'Patient From iPad', phone: '01000000002' })
await until(async () => (await names(A)).includes('Patient From iPad'), 'A gets the iPad\'s patient')
await A.call('patients:create', { full_name: 'Second From Laptop', phone: '01000000003' })
await until(async () => (await names(B)).includes('Second From Laptop'), 'the iPad gets A\'s new patient')
const devices = await A.call('sync:devices')
console.log('  devices:', JSON.stringify(devices).slice(0, 300))
must((await names(A)) === (await names(B)), 'same patients on both')

await A.call('auth:logout')
await B.call('auth:logout')
A.stop()
B.stop()
console.log('IOS SYNC CHECK OK', T)
process.exit(0)
