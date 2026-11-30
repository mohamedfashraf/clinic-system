import { describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3-multiple-ciphers'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'

const { dir } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as typeof import('fs')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const os = require('os') as typeof import('os')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('path') as typeof import('path')
  return { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'cm-relay-')) }
})
vi.mock('electron', () => ({ app: { getPath: () => dir, getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test' } }))

import { Relay, SHARDS, type Store } from '../relay/src/core'
import { randomKey, unwrapKey, wrapKey } from '../src/main/crypto'
import { migrate, openEncrypted, type DB } from '../src/main/db'
import type { Keystore } from '../src/main/keystore'
import { getState, letterOf, roster, setState, SyncClient, type Http, type Identity } from '../src/main/sync/client'
import { codeId, makeCode, packMessage, randomId, unwrapMine, wrapFor, makeKeys, openMessage } from '../src/main/sync/crypto'
import { applyKeep, becomeDevice, createClinic, joinClinic, keepOf, loadIdentity, saveIdentity } from '../src/main/sync/join'
import { attachSync, waiting } from '../src/main/sync/log'
import { createPatient, searchPatients, updatePatient } from '../src/main/services/patients'
import { createInvoice, getInvoice } from '../src/main/services/invoices'
import { addPhotos, getPhotoDataUrl } from '../src/main/services/misc'
import type { SessionUser } from '../src/shared/types'

const user: SessionUser = { id: 1, username: 'doc', displayName: 'D', role: 'admin', access: null }
const SETUP = 'setup-key'
let n = 0

/** The real service code, on an ordinary database instead of Cloudflare's. */
function service() {
  const db = new Database(':memory:')
  const fixed = (r: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Buffer.isBuffer(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v]))
  const clinics = new Map<string, Relay>()
  const codes = new Map<string, string>()
  const st = { online: true, now: 0, seen: [] as Buffer[], loseAnswer: false, calls: 0, tamper: null as ((b: Buffer) => Buffer) | null }
  const sql = {
    all: (q: string, ...b: unknown[]) => {
      const s = db.prepare(q)
      const args = b.map((x) => (x instanceof ArrayBuffer ? Buffer.from(x) : x))
      return s.reader ? (s.all(...args) as Record<string, unknown>[]).map(fixed) : (s.run(...args), [])
    },
    tx: <T>(fn: () => T): T => db.transaction(fn)()
  }
  const files = Array.from({ length: SHARDS }, () => new Map<string, Uint8Array>())
  const store: Store = {
    put: async (n, k, b) => void files[n].set(k, b.slice()),
    get: async (n, k) => files[n].get(k) ?? null,
    del: async (n, ks) => ks.forEach((k) => files[n].delete(k))
  }
  const http: Http = async (method, url, headers, body) => {
    if (!st.online) throw new Error('offline')
    st.calls++
    const u = new URL(url)
    if (body) st.seen.push(Buffer.from(body))
    if (u.pathname === '/find') {
      const c = codes.get(u.searchParams.get('code')!)
      return { status: c ? 200 : 404, body: Buffer.from(JSON.stringify(c ? { clinic: c } : { error: 'wrong_code' })) }
    }
    const m = /^\/c\/([0-9a-f]{32})(\/.*)$/.exec(u.pathname)!
    if (m[2] === '/create' && headers['x-setup'] !== SETUP) return { status: 403, body: Buffer.from('{"error":"setup_key"}') }
    let relay = clinics.get(m[1])
    if (!relay) clinics.set(m[1], (relay = new Relay(sql, () => {}, store, () => 1, () => Date.now() + st.now)))
    const r = await relay.handle({ method, path: m[2], query: u.searchParams, headers: (h) => headers[h] ?? null, body: new Uint8Array(body ?? Buffer.alloc(0)) })
    if (m[2] === '/offer' && r.status === 200 && method === 'POST') codes.set(u.searchParams.get('code')!, m[1])
    if (st.loseAnswer && m[2] === '/push') throw new Error('answer lost')
    let out = r.bytes ? Buffer.from(r.bytes) : Buffer.from(JSON.stringify(r.json ?? {}))
    if (st.tamper && m[2] === '/pull') out = st.tamper(out)
    return { status: r.status, body: out }
  }
  return { http, db, st, files, rows: (t: string) => (db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c }
}

interface Laptop {
  db: DB
  mk: Buffer
  me: Identity
  ks: { v: Keystore }
  photos: string
  client: SyncClient
  replaced: Buffer[]
  file: string
}
function laptop(http: Http, db: DB, mk: Buffer, me: Identity, ks: Keystore, file: string): Laptop {
  const photos = join(dir, `ph${n++}`)
  mkdirSync(photos, { recursive: true })
  const l = { db, mk, me, ks: { v: ks }, photos, replaced: [] as Buffer[], file } as Laptop
  l.client = new SyncClient({
    db, me, http, photosDir: photos,
    loadKeystore: () => JSON.parse(JSON.stringify(l.ks.v)) as Keystore,
    saveKeystore: (k) => (l.ks.v = k),
    changed: () => {},
    replace: (b) => l.replaced.push(b),
    tmpFile: () => join(dir, `tmp${n++}.db`)
  })
  return l
}

async function first(http: Http): Promise<Laptop> {
  const mk = randomKey()
  const file = join(dir, `r${n++}.db`)
  const db = openEncrypted(file, mk)
  migrate(db)
  attachSync(db)
  db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (1,'doc','D','admin','now')").run()
  createPatient(db, user, { full_name: 'Mona Secretname', phone: '01011112222' } as never)
  const ks: Keystore = { version: 1, createdAt: 'x', users: [{ id: 1, username: 'doc', wrapped: await wrapKey(mk, 'secret123') }], recovery: await wrapKey(mk, 'CODE'), failed: {} }
  const me = await createClinic(db, http, { url: 'http://localhost', setupKey: SETUP, name: 'Clinic PC' })
  const l = laptop(http, db, mk, me, ks, file)
  l.client.markLoginsSent()
  return l
}

async function add(http: Http, a: Laptop, name = 'Doctor laptop'): Promise<Laptop> {
  const code = await a.client.offer('My clinic')
  const file = join(dir, `r${n++}.db`)
  const j = joinClinic(http, { url: 'http://localhost', code, name, dbFile: file, wait: () => new Promise((r) => setTimeout(r, 5)) })
  for (let i = 0; i < 200 && !(await a.client.finishOffer(code, a.mk)); i++) await new Promise((r) => setTimeout(r, 5))
  const x = await j
  const db = openEncrypted(file, x.mk)
  attachSync(db)
  const l = laptop(http, db, x.mk, x.me, x.keystore, file)
  l.client.markLoginsSent()
  return l
}
const sync = async (...ls: Laptop[]): Promise<void> => {
  for (let i = 0; i < 2; i++) for (const l of ls) await l.client.run()
}
const names = (l: Laptop): string[] => (l.db.prepare('SELECT full_name AS n FROM patients ORDER BY id').all() as { n: string }[]).map((r) => r.n)
const add1 = (l: Laptop, name: string): number => createPatient(l.db, user, { full_name: name, phone: '01099998888' } as never)

describe('the service', () => {
  it('two laptops: join with a code, then everything goes both ways, also after being offline', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    expect([b.me.no, b.me.letter, names(b)]).toEqual([1, 'B', ['Mona Secretname']])
    expect(roster(b.db).map((d) => [d.letter, d.name])).toEqual([['A', 'Clinic PC'], ['B', 'Doctor laptop']])
    const inv = createInvoice(b.db, user, { patientId: 1, items: [{ kind: 'custom', description: 'x', qty: 1, unitPrice: 10 }] as never, discount: 0, payment: { amount: 5, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
    await sync(b, a)
    expect(getInvoice(a.db, inv.invoiceId)).toMatchObject({ number: 'B-1', paid: 5 })
    s.st.online = false
    add1(a, 'Offline A')
    add1(b, 'Offline B')
    await expect(a.client.run()).rejects.toThrow('offline')
    expect(waiting(a.db)).toBeGreaterThan(0)
    s.st.online = true
    await sync(a, b)
    expect(names(a).sort()).toEqual(['Mona Secretname', 'Offline A', 'Offline B'])
    expect(names(b).sort()).toEqual(names(a).sort())
    expect(waiting(a.db) + waiting(b.db)).toBe(0)
  })

  it('is a mailbox: once every laptop has a message or photo, nothing is left', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    const pic = join(dir, 'p.jpg')
    writeFileSync(pic, Buffer.alloc(2_500_000, 7))
    const [id] = addPhotos(a.db, user, a.mk, a.photos, 1, [pic], 'before', null, null)
    await a.client.run()
    expect(s.rows('blobs')).toBe(3) // in parts, spread over the objects that share the space
    expect(s.files.filter((f) => f.size > 0).length).toBe(3)
    const use = await a.client.status()
    expect([use.limit, use.used > 2_500_000, use.used < 2_700_000, use.today.requests > 0, use.perDay.requests]).toEqual([5_000_000_000, true, true, true, 100_000])
    expect(s.rows('msgs')).toBeGreaterThan(0)
    await sync(b, a, b, a)
    expect(getPhotoDataUrl(b.db, b.mk, b.photos, id)).toBe(getPhotoDataUrl(a.db, a.mk, a.photos, id))
    expect([s.rows('msgs'), s.rows('blobs'), s.rows('blob_info'), s.rows('trash'), s.files.reduce((n, f) => n + f.size, 0)]).toEqual([0, 0, 0, 0, 0])
    expect((await a.client.status()).used).toBe(0)
  })

  it('a photo that is gone from the service is asked for again, from any laptop that has it', async () => {
    const s = service()
    const a = await first(s.http)
    const pic = join(dir, 'q.jpg')
    writeFileSync(pic, 'picture-bytes')
    const [id] = addPhotos(a.db, user, a.mk, a.photos, 1, [pic], 'before', null, null)
    await a.client.run()
    const b = await add(s.http, a) // joined later: the service no longer has the photo
    await sync(b, a, b)
    expect(getPhotoDataUrl(b.db, b.mk, b.photos, id)).toContain(Buffer.from('picture-bytes').toString('base64'))
    const c = await add(s.http, b, 'Third')
    const f = (a.db.prepare('SELECT file FROM photos').get() as { file: string }).file
    unlinkSync(join(a.photos, f)) // even when the laptop that took it lost it
    await sync(c, b, a, c, a)
    expect(existsSync(join(c.photos, f)) && existsSync(join(a.photos, f))).toBe(true)
  })

  it('never sees anything readable', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    add1(a, 'Zainab Verysecret')
    const pic = join(dir, 'x.jpg')
    writeFileSync(pic, 'PLAINPICTURE'.repeat(50))
    addPhotos(a.db, user, a.mk, a.photos, 1, [pic], 'before', 'caption-secret', null)
    await sync(a, b)
    const dump = Buffer.concat([...s.st.seen, s.db.serialize(), ...s.files.flatMap((f) => [...f.values()].map((b) => Buffer.from(b)))])
    for (const t of ['Mona', 'Secretname', 'Zainab', 'Verysecret', '01011112222', 'PLAINPICTURE', 'caption-secret', 'secret123', 'Clinic PC', 'Doctor laptop', a.mk.toString('hex')]) {
      expect([t, dump.includes(Buffer.from(t))]).toEqual([t, false])
    }
    expect(dump.includes(a.mk)).toBe(false)
  })

  it('a lost answer sends again and changes nothing twice', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a, b)
    createInvoice(a.db, user, { patientId: 1, items: [{ kind: 'custom', description: 'x', qty: 1, unitPrice: 10 }] as never, discount: 0, payment: { amount: 5, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
    s.st.loseAnswer = true
    for (let i = 0; i < 3; i++) await a.client.run().catch(() => {})
    s.st.loseAnswer = false
    await sync(a, b)
    expect((b.db.prepare('SELECT count(*) AS c FROM payments').get() as { c: number }).c).toBe(1)
    expect(waiting(a.db)).toBe(0)
  })

  it('refuses unsigned, wrongly signed, old and unknown requests', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    const url = `http://localhost/c/${a.me.clinic}`
    const code = async (headers: Record<string, string>): Promise<number> => (await s.http('GET', url + '/pull?after=0', headers)).status
    expect(await code({})).toBe(401)
    expect(await code({ 'x-device': a.me.id, 'x-time': String(Date.now()), 'x-sig': '00'.repeat(64) })).toBe(401)
    const other = new SyncClient({ ...(a.client as unknown as { o: never }).o as object, me: { ...a.me, keys: makeKeys() } } as never)
    await expect(other.pull()).rejects.toThrow('unsigned')
    a.client.offset = -10 * 60_000
    await expect(a.client.pull()).rejects.toThrow('unsigned')
    await a.client.checkTime()
    await a.client.pull()
    // Creating the clinic again, or without the setup key, is refused.
    expect((await s.http('POST', url + '/create', { 'x-setup': SETUP }, Buffer.from('{}'))).status).toBe(409)
    expect((await s.http('POST', `http://localhost/c/${randomId()}/create`, {}, Buffer.from('{}'))).status).toBe(403)
    expect((await s.http('PUT', url + '/blob?name=../x&part=0&parts=1', {}, Buffer.from('x'))).status).toBe(401)
    void b
  })

  it('changed, invented or moved messages from the service are not accepted', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a, b)
    add1(a, 'Real')
    await a.client.run()
    s.st.tamper = (out) => {
      const j = JSON.parse(out.toString()) as { msgs: { body: string }[] }
      for (const m of j.msgs) {
        const raw = Buffer.from(m.body, 'base64')
        raw[raw.length - 1] ^= 1
        m.body = raw.toString('base64')
      }
      return Buffer.from(JSON.stringify(j))
    }
    await b.client.run()
    expect([names(b).includes('Real'), b.client.damaged]).toEqual([false, 1])
    s.st.tamper = null
    // A message of an unknown laptop that the service put in, correctly signed by itself.
    const ghost = makeKeys(), gid = randomId()
    const key = Buffer.from((JSON.parse(getState(a.db, 'epochs')!) as Record<string, string>)['0'], 'hex')
    const forged = packMessage({ v: 1, k: 'ops', ops: [{ t: 'patients', r: '1', o: 'u', h: '999999999999999-00000-0009', d: { full_name: 'Hacked' } }] }, { clinic: a.me.clinic, dev: gid, id: randomId(), epoch: 0, key, keys: ghost })
    s.db.prepare('INSERT INTO msgs(id, dev, at, size, body) VALUES (?,?,?,?,?)').run(randomId(), gid, 1, forged.length, forged)
    s.db.prepare("UPDATE meta SET v = (SELECT MAX(seq) FROM msgs) WHERE k = 'top'").run()
    await b.client.run()
    expect(names(b)[0]).toBe('Mona Secretname')
    // A real message shown as if another laptop had sent it.
    const mine = packMessage({ a: 1 }, { clinic: a.me.clinic, dev: a.me.id, id: randomId(), epoch: 0, key, keys: a.me.keys })
    expect(() => openMessage(mine, { clinic: a.me.clinic, dev: b.me.id, pub: b.me.keys.signPub, key: () => key })).toThrow()
    expect(() => openMessage(mine, { clinic: randomId(), dev: a.me.id, pub: a.me.keys.signPub, key: () => key })).toThrow()
  })

  it('a lost laptop is blocked: no new data, can send nothing, and has no key for what comes next', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    const c = await add(s.http, a, 'Stolen')
    add1(c, 'Sent before')
    await sync(c, a, b)
    add1(c, 'After theft')
    await a.client.block(c.me.id)
    await expect(c.client.run()).rejects.toThrow('blocked')
    add1(a, 'New patient')
    await sync(a, b, a)
    expect(names(b)).toContain('New patient')
    expect(names(b)).toContain('Sent before')
    expect(names(b)).not.toContain('After theft')
    const keysOf = (l: Laptop): string[] => Object.keys(JSON.parse(getState(l.db, 'epochs')!) as object)
    expect([keysOf(a), keysOf(b), keysOf(c)]).toEqual([['0', '1'], ['0', '1'], ['0']])
    expect(roster(b.db).find((d) => d.id === c.me.id)!.blocked).toBe(true)
    // Messages for a blocked laptop are not kept.
    expect(s.rows('msgs')).toBe(0)
    // The rest keeps working in both directions, with the new key; also a new laptop.
    add1(b, 'From B')
    const d = await add(s.http, b, 'Fourth')
    await sync(b, a, d)
    expect([names(a).includes('From B'), names(d).includes('From B'), d.me.letter]).toEqual([true, true, 'D'])
  })

  it('a join code works once, for 15 minutes, and cannot be guessed', async () => {
    const s = service()
    const a = await first(s.http)
    const wait = (): Promise<void> => Promise.reject(new Error('stop'))
    const tryJoin = (code: string): Promise<unknown> => joinClinic(s.http, { url: 'http://localhost', code, name: 'x', dbFile: join(dir, 'no.db'), wait })
    await expect(tryJoin(makeCode())).rejects.toThrow('wrong_code')
    const code = await a.client.offer('C')
    await expect(tryJoin(code)).rejects.toThrow('stop') // answered, waits for the admin
    await expect(tryJoin(code.toLowerCase().replace(/-/g, ' '))).rejects.toThrow('used')
    const late = await a.client.offer('C')
    s.st.now = 16 * 60_000
    await expect(tryJoin(late)).rejects.toThrow('wrong_code')
    s.st.now = 0
    await a.client.offer('C')
    const url = `http://localhost/c/${a.me.clinic}/join/offer?code=`
    const st: number[] = []
    for (let i = 0; i < 12; i++) st.push((await s.http('GET', url + codeId(makeCode()), {})).status)
    expect(st.slice(0, 10).every((x) => x === 404) && st[11] === 429).toBe(true)
  })

  it('a changed password, a new user and a disabled one reach the other laptops', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a, b)
    a.ks.v.users[0].wrapped = await wrapKey(a.mk, 'newpass123')
    a.ks.v.users.push({ id: 50, username: 'nour', wrapped: await wrapKey(a.mk, 'nourpass1') })
    a.db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (50,'nour','Nour','staff','now')").run()
    await sync(a, b)
    const pw = async (l: Laptop, id: number, p: string): Promise<boolean> => !!(await unwrapKey(l.ks.v.users.find((u) => u.id === id)!.wrapped, p))
    expect([await pw(b, 1, 'newpass123'), await pw(b, 1, 'secret123'), await pw(b, 50, 'nourpass1')]).toEqual([true, false, true])
    a.db.prepare('UPDATE users SET active = 0 WHERE id = 50').run()
    await sync(a, b)
    expect((b.db.prepare('SELECT active FROM users WHERE id = 50').get() as { active: number }).active).toBe(0)
    await sync(b, a)
    expect(await pw(a, 1, 'newpass123')).toBe(true)
  })

  it('a laptop with an older app waits without losing anything, and its own work is still sent', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a, b)
    const key = Buffer.from((JSON.parse(getState(a.db, 'epochs')!) as Record<string, string>)['0'], 'hex')
    const id = randomId()
    await a.client.req('POST', '/push', { id }, packMessage({ v: 999, k: 'ops', ops: [] }, { clinic: a.me.clinic, dev: a.me.id, id, epoch: 0, key, keys: a.me.keys }))
    const cur = getState(b.db, 'cursor')
    await expect(b.client.pull()).rejects.toThrow('update_needed')
    expect(getState(b.db, 'cursor')).toBe(cur)
    add1(b, 'Still sent')
    await b.client.push()
    await a.client.run()
    expect(names(a)).toContain('Still sent')
  })

  it('restoring a backup for everyone', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    const old = join(dir, `bk${n++}.db`)
    a.db.prepare('VACUUM INTO ?').run(old)
    const gone = add1(a, 'Added after the backup')
    await sync(a, b)
    const keep = keepOf(a.db)
    a.db.close()
    const db = openEncrypted(old, a.mk)
    applyKeep(db, a.me, keep)
    attachSync(db)
    const a2 = laptop(s.http, db, a.mk, a.me, a.ks.v, old)
    setState(db, 'publish', '1') // as after a real restore: the copy must not make the others publish it back
    await a2.client.publishRestore()
    add1(b, 'Made on B, not sent')
    await expect(b.client.run()).rejects.toThrow('restarting')
    expect(b.replaced.length).toBe(1)
    const keepB = keepOf(b.db)
    const f = join(dir, `bk${n++}.db`)
    writeFileSync(f, b.replaced[0])
    const db2 = openEncrypted(f, b.mk)
    applyKeep(db2, b.me, keepB)
    expect(getState(db2, 'publish')).toBe(null)
    attachSync(db2)
    const b2 = laptop(s.http, db2, b.mk, b.me, b.ks.v, f)
    await sync(b2, a2)
    expect([names(a2), names(b2)]).toEqual([['Mona Secretname'], ['Mona Secretname']])
    const again = add1(a2, 'New')
    expect(again).toBeGreaterThan(gone) // the id of the lost row is not given again
    expect(searchPatients(a2.db, 'New').rows[0].file_no).toBe('A-3')
    add1(b2, 'From B')
    await sync(a2, b2, a2)
    expect(names(a2)).toEqual(names(b2))
    expect(names(a2).length).toBe(3)
  })

  it('the identity file only opens with the master key, and a backup copy is not a twin', async () => {
    const s = service()
    const a = await first(s.http)
    const f = join(dir, 'sync.json')
    saveIdentity(f, a.me, a.mk)
    expect(loadIdentity(f, a.mk)).toEqual(a.me)
    expect(loadIdentity(f, randomKey())).toBe(null)
    expect(readFileSync(f, 'utf8').includes(a.me.keys.signPriv)).toBe(false)
    expect((a.db.serialize() as Buffer).includes(Buffer.from(a.me.keys.signPriv))).toBe(false)
    const x = join(dir, `cp${n++}.db`)
    a.db.prepare('VACUUM INTO ?').run(x)
    const db = openEncrypted(x, a.mk)
    becomeDevice(db, { no: 5, letter: 'F' })
    expect(add1({ db } as Laptop, 'x')).toBe(50_000_000_001)
  })

  it('small pieces', () => {
    expect([0, 25, 26, 27].map(letterOf)).toEqual(['A', 'Z', 'AA', 'AB'])
    const k = makeKeys(), other = makeKeys()
    const w = wrapFor(k.boxPub, Buffer.from('key'), 'l')
    expect(unwrapMine(k, w, 'l').toString()).toBe('key')
    expect(() => unwrapMine(other, w, 'l')).toThrow()
    expect(() => unwrapMine(k, w, 'm')).toThrow()
    void [setState, updatePatient]
  })

  it('many laptops, random internet: all end identical', async () => {
    const s = service()
    const a = await first(s.http)
    const ls = [a, await add(s.http, a), await add(s.http, a, 'C')]
    let seed = 42
    const rand = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
    for (let i = 0; i < 150; i++) {
      const l = ls[Math.floor(rand() * 3)]
      const r = rand()
      if (r < 0.4) add1(l, 'P' + i)
      else if (r < 0.7) updatePatient(l.db, user, 1, { full_name: 'M' + i, phone: '01011112222', address: 'a' + i } as never)
      else createInvoice(l.db, user, { patientId: 1, items: [{ kind: 'custom', description: 'x', qty: 1, unitPrice: 10 }] as never, discount: 0, payment: { amount: 5, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
      if (rand() < 0.3) {
        s.st.online = rand() < 0.7
        s.st.loseAnswer = rand() < 0.2
        await ls[Math.floor(rand() * 3)].client.run().catch(() => {})
      }
    }
    s.st.online = true
    s.st.loseAnswer = false
    await sync(...ls)
    const all = (l: Laptop): unknown => ['patients', 'invoices', 'payments', 'invoice_items', 'audit_log'].map((t) => l.db.prepare(`SELECT * FROM ${t} ORDER BY id`).all())
    expect(all(ls[1])).toEqual(all(a))
    expect(all(ls[2])).toEqual(all(a))
  }, 60_000)
})
