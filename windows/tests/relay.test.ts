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

import { Relay, SHARDS, type Store } from '../../relay/src/core'
import { invitePage, isInvitePath } from '../../relay/src/page'
import { randomKey, unwrapKey, wrapKey } from '../src/main/crypto'
import { migrate, openEncrypted, type DB } from '../src/main/db'
import type { Keystore } from '../src/main/keystore'
import { getState, letterOf, roster, setState, signed, SyncClient, type Http, type Identity } from '../src/main/sync/client'
import { inviteKeys, packMessage, randomId, unwrapMine, wrapFor, makeKeys, openMessage } from '../src/main/sync/crypto'
import { applyKeep, becomeDevice, createClinic, findInvite, inviteLink, joinClinic, keepOf, loadIdentity, readInvite, readSetup, saveIdentity } from '../src/main/sync/join'
import { attachSync, waiting } from '../src/main/sync/log'
import { fingerprint } from '../src/main/sync/check'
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
  const out0 = (path: string, r: { json?: unknown }): void => st.mitm?.(path, r)
  const st = { on: new Set<string>(), online: true, now: 0, seen: [] as Buffer[], loseAnswer: false, calls: 0, live: [] as string[], tamper: null as ((b: Buffer) => Buffer) | null, mitm: null as ((path: string, r: { json?: unknown }) => void) | null }
  // Every clinic has its own database on Cloudflare; the tests look into the first one.
  const empty = (): typeof sql => {
    const x = new Database(':memory:')
    return { all: (q, ...b) => { const st = x.prepare(q); return st.reader ? (st.all(...b) as Record<string, unknown>[]) : (st.run(...b), []) }, tx: (fn) => x.transaction(fn)() }
  }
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
  let last: Relay | null = null
  const http: Http = async (method, url, headers, body) => {
    if (!st.online) throw new Error('offline')
    st.calls++
    const u = new URL(url)
    if (body) st.seen.push(Buffer.from(body))
    const m = /^\/c\/([0-9a-f]{32})(\/.*)$/.exec(u.pathname)!
    if (m[2] === '/create' && headers['x-setup'] !== SETUP) return { status: 403, body: Buffer.from('{"error":"setup_key"}') }
    let relay = clinics.get(m[1])
    if (!relay) clinics.set(m[1], (relay = new Relay(clinics.size ? empty() : sql, (_x, what) => void st.live.push(what ?? 'new'), store, () => 1, () => Date.now() + st.now, () => st.on)))
    last = relay
    const r = await relay.handle({ method, path: m[2], query: u.searchParams, headers: (h) => headers[h] ?? null, body: new Uint8Array(body ?? Buffer.alloc(0)) })
    if (st.mitm) out0(m[2], r)
    if (st.loseAnswer && m[2] === '/push') throw new Error('answer lost')
    let out = r.bytes ? Buffer.from(r.bytes) : Buffer.from(JSON.stringify(r.json ?? {}))
    if (st.tamper && m[2] === '/pull') out = st.tamper(out)
    return { status: r.status, body: out }
  }
  return { http, db, st, files, relay: () => last!, rows: (t: string) => (db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c }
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

/** The invitation of a person, and the PC that uses it. */
const invite = async (a: Laptop, user = 1, shared = true): Promise<string> => inviteLink(a.me, (await a.client.invite(user, shared, 'Guest')).secret)
async function use(http: Http, link: string, password: string, name: string): Promise<Laptop> {
  const file = join(dir, `r${n++}.db`)
  const x = await joinClinic(http, { invite: 'Join us: ' + link + ' bye', password, name, dbFile: file })
  const db = openEncrypted(file, x.mk)
  attachSync(db)
  const l = laptop(http, db, x.mk, x.me, x.keystore, file)
  l.client.markLoginsSent()
  return l
}
const add = async (http: Http, a: Laptop, name = 'Doctor laptop', users: number[] | null = null): Promise<Laptop> =>
  use(http, await invite(a, users?.[0] ?? 1, !users), users ? 'nourpass1' : 'secret123', name)
const sync = async (...ls: Laptop[]): Promise<void> => {
  for (let i = 0; i < 2; i++) for (const l of ls) await l.client.run()
}
const names = (l: Laptop): string[] => (l.db.prepare('SELECT full_name AS n FROM patients ORDER BY id').all() as { n: string }[]).map((r) => r.n)
const add1 = (l: Laptop, name: string): number => createPatient(l.db, user, { full_name: name, phone: '01099998888' } as never)

describe('the service', () => {
  it('an invitation opened in a browser shows how to join; a new PC finds it in a copied message', async () => {
    expect(isInvitePath('/j/' + 'a1'.repeat(16))).toBe(true)
    for (const p of ['/', '/j/', '/j/xyz', '/c/' + 'a1'.repeat(16) + '/sync', '/j/' + 'a1'.repeat(16) + '/x']) expect(isInvitePath(p)).toBe(false)
    const r = invitePage()
    expect(r.headers.get('content-type')).toContain('text/html')
    expect(r.headers.get('referrer-policy')).toBe('no-referrer')
    const html = await r.text()
    for (const w of ['Join my clinic', 'الانضمام إلى عيادتي', 'releases/latest', 'location.href']) expect(html).toContain(w)
    // The app takes only the invitation out of the copied text.
    const link = 'https://clinic.example.workers.dev/j/' + 'a1'.repeat(16) + '#' + 'b2'.repeat(16)
    expect(findInvite('مرحبا\nYou are invited.\n' + link.replace('#' + 'b2'.repeat(16), '#' + 'B2'.repeat(16)) + '\nIt works once.')).toBe(link)
    for (const t of ['', 'hello', link.slice(0, -1), link.replace('#', '/')]) expect(findInvite(t)).toBeNull()
  })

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
    // A clock that jumped (sleep, a time change) is refused once; the app compares the clocks again and goes on.
    a.client.offset = -10 * 60_000
    expect((await code(signed(a.me, 'GET', '/pull', { after: '0' }, Buffer.alloc(0), Date.now() + a.client.offset).headers))).toBe(401)
    await a.client.pull()
    expect(Math.abs(a.client.offset)).toBeLessThan(60_000)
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

  describe('joining', () => {
    const nour = async (a: Laptop): Promise<void> => {
      a.ks.v.users.push({ id: 50, username: 'nour', wrapped: await wrapKey(a.mk, 'nourpass1') })
      a.db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (50,'nour','Nour','staff','now')").run()
    }
    const went = async (s: ReturnType<typeof service>, link: string, pw: string): Promise<string> => {
      const f = join(dir, `no${n++}.db`)
      const r = await joinClinic(s.http, { invite: link, password: pw, name: 'X', dbFile: f }).then(() => 'joined', (e: Error) => e.message)
      if (r !== 'joined') expect(existsSync(f)).toBe(false)
      return r
    }

    it('needs the password too; a wrong one uses nothing up; works once', async () => {
      const s = service()
      const a = await first(s.http)
      await nour(a)
      const link = await invite(a, 50, false)
      expect(s.db.prepare('SELECT limited, pending FROM devices WHERE pending = 1').get()).toEqual({ limited: 1, pending: 1 })
      expect(await went(s, link, 'wrong')).toBe('wrong_password')
      expect(await went(s, link, 'secret123')).toBe('wrong_password') // somebody else's password
      const b = await use(s.http, link, 'nourpass1', 'Nour laptop')
      expect([b.me.letter, names(b), b.ks.v.users.map((u) => u.id)]).toEqual(['B', ['Mona Secretname'], [50]])
      expect(await went(s, link, 'nourpass1')).toBe('invite_over')
      await sync(a, b, a)
      const d = roster(a.db).find((x) => x.id === b.me.id)!
      expect([d.name, d.pending, d.sign, d.box]).toEqual(['Nour laptop', false, b.me.keys.signPub, b.me.keys.boxPub])
      expect(s.files.reduce((t, f) => t + f.size, 0)).toBe(0) // the package is gone
      add1(b, 'From Nour')
      await sync(b, a)
      expect(names(a)).toContain('From Nour')
    })

    it('what is not an invitation, a changed one, another clinic', async () => {
      const s = service()
      const a = await first(s.http)
      const link = await invite(a)
      for (const x of ['', 'hello', 'http://localhost/j/' + a.me.clinic, link + 'ab']) expect(await went(s, x, 'secret123')).toBe('bad_invite')
      expect(await went(s, inviteLink(a.me, randomId()), 'secret123')).toBe('invite_over')
      expect(await went(s, link.replace(a.me.clinic, randomId()), 'secret123')).toBe('invite_over')
      // The whole message pasted into one line, as WhatsApp gives it.
      const msg = 'You are invited to X.1. Install: https://github.com/a/b/releases/latest2. Choose "Join"3. Paste (username: doc):' + link + 'It works once, until 2026.'
      expect(readInvite(msg)).toEqual(readInvite(link))
      expect(readInvite('(اسم المستخدم: doc):' + link + 'تعمل مرة واحدة')).toEqual(readInvite(link))
      expect(() => readInvite(link.replace('http://localhost', 'http://evil.example'))).toThrow('https_only')
      expect(await went(s, link, 'secret123')).toBe('joined')
    })

    it('expired, cancelled, the person disabled, or too many: refused, and nothing is kept', async () => {
      const s = service()
      const a = await first(s.http)
      await nour(a)
      const b = await add(s.http, a)
      const kept = (): number => s.files.reduce((t, f) => t + f.size, 0)
      const cancelled = await invite(a)
      await a.client.block(roster(a.db).find((d) => d.pending)!.id)
      expect([await went(s, cancelled, 'secret123'), kept()]).toEqual(['invite_over', 0])
      const disabled = await invite(a, 50, false)
      a.db.prepare('UPDATE users SET active = 0 WHERE id = 50').run()
      await a.client.run()
      expect([await went(s, disabled, 'nourpass1'), kept()]).toEqual(['invite_over', 0])
      a.db.prepare('UPDATE users SET active = 1 WHERE id = 50').run()
      const reset = await invite(a, 50, false)
      await a.client.cancelInvites(50)
      expect(await went(s, reset, 'nourpass1')).toBe('invite_over')
      const late = await invite(a)
      s.st.now = 24 * 3_600_000 + 1000
      expect([await went(s, late, 'secret123'), kept()]).toEqual(['invite_over', 0])
      await sync(a, b, a)
      expect(s.rows('msgs')).toBe(0) // an invitation nobody uses holds nothing back
      for (let i = 0; i < 10; i++) await invite(a)
      await expect(invite(a)).rejects.toThrow('too_many_invites')
    })

    it('with the invitation but no password: no data, and whatever is sent is ignored', async () => {
      const s = service()
      const a = await first(s.http)
      const b = await add(s.http, a)
      const link = await invite(a)
      const { id, keys } = inviteKeys(readInvite(link).secret, a.me.clinic)
      const thief = new SyncClient({ db: a.db, me: { ...a.me, id, keys }, http: s.http, photosDir: dir, loadKeystore: () => null, saveKeystore: () => {}, changed: () => {}, replace: () => {}, tmpFile: () => '' })
      for (const [m, p] of [['GET', '/pull'], ['GET', '/status'], ['POST', '/push'], ['POST', '/block'], ['POST', '/device'], ['POST', '/gotblob'], ['POST', '/reset']]) await expect(thief.req(m, p)).rejects.toThrow('pending')
      await expect(thief.req('GET', '/blob', { name: 'snap-12345678', part: '0' })).rejects.toThrow('pending')
      // It takes the place, but can't make a message the others accept: it has no sync key.
      const evil = makeKeys(), mid = randomId()
      const msg = packMessage({ v: 9, k: 'accept', sign: evil.signPub, box: evil.boxPub, name: 'E' }, { clinic: a.me.clinic, dev: id, id: mid, epoch: 0, key: Buffer.alloc(32, 1), keys })
      await thief.req('POST', '/accept', {}, Buffer.from(JSON.stringify({ pub: evil.signPub, id: mid, msg: msg.toString('base64') })))
      await sync(b, a)
      expect(roster(b.db).find((d) => d.id === id)).toMatchObject({ sign: keys.signPub, pending: true })
      add1(a, 'Later')
      await a.client.run()
      expect(names(b)).not.toContain('E')
      // The place it took is closed after a day, and nothing is kept for it any more.
      s.st.now = 24 * 3_600_000 + 1000
      await sync(a, b, a)
      await expect(thief.req('POST', '/accept', {}, Buffer.from('{}'))).rejects.toThrow()
      expect(roster(a.db).find((d) => d.id === id)!.blocked).toBe(true)
      await sync(b, a)
      expect(s.rows('msgs')).toBe(0)
    })

    it('the service can not put in its own laptop, not even with the invitation it stored', async () => {
      const s = service()
      const a = await first(s.http)
      const b = await add(s.http, a)
      const link = await invite(a)
      const { secret } = readInvite(link)
      const { id } = inviteKeys(secret, a.me.clinic)
      const dump = Buffer.concat([...s.st.seen, s.db.serialize(), ...s.files.flatMap((f) => [...f.values()].map((x) => Buffer.from(x)))])
      for (const t of [secret, a.mk.toString('hex'), 'Mona', 'doc"', 'secret123']) expect([t, dump.includes(Buffer.from(t))]).toEqual([t, false])
      const evil = makeKeys()
      s.db.prepare('UPDATE devices SET pub = ?, invite = ?, pending = 0 WHERE id = ?').run(evil.signPub, evil.signPub, id)
      const key = Buffer.from((JSON.parse(getState(a.db, 'epochs')!) as Record<string, string>)['0'], 'hex') // even if it had this
      for (const m of [{ v: 9, k: 'accept', sign: evil.signPub, box: evil.boxPub, name: 'E' }, { v: 9, k: 'ops', ops: [{ t: 'patients', r: '1', o: 'u', h: '999999999999999-00000-0009', d: { full_name: 'Hacked' } }] }]) {
        const raw = packMessage(m, { clinic: a.me.clinic, dev: id, id: randomId(), epoch: 0, key, keys: evil })
        s.db.prepare('INSERT INTO msgs(id, dev, at, size, body) VALUES (?,?,?,?,?)').run(randomId(), id, 1, raw.length, raw)
      }
      s.db.prepare("UPDATE meta SET v = (SELECT MAX(seq) FROM msgs) WHERE k = 'top'").run()
      await b.client.pull()
      expect([names(b)[0], roster(b.db).find((d) => d.id === id)!.pending]).toEqual(['Mona Secretname', true])
    })

    it('nobody can take the place of a laptop that already joined, or send for an unused invitation', async () => {
      const s = service()
      const a = await first(s.http)
      const b = await add(s.http, a)
      const link = await invite(a)
      const inv = inviteKeys(readInvite(link).secret, a.me.clinic)
      const key = Buffer.from((JSON.parse(getState(a.db, 'epochs')!) as Record<string, string>)['0'], 'hex')
      const put = (dev: string, m: unknown, keys: ReturnType<typeof makeKeys>): void => {
        const raw = packMessage(m, { clinic: a.me.clinic, dev, id: randomId(), epoch: 0, key, keys })
        s.db.prepare('INSERT INTO msgs(id, dev, at, size, body) VALUES (?,?,?,?,?)').run(randomId(), dev, 1, raw.length, raw)
        s.db.prepare("UPDATE meta SET v = (SELECT MAX(seq) FROM msgs) WHERE k = 'top'").run()
      }
      const evil = makeKeys()
      put(inv.id, { v: 9, k: 'ops', ops: [{ t: 'patients', r: '1', o: 'u', h: '999999999999999-00000-0009', d: { full_name: 'Hacked' } }] }, inv.keys)
      put(b.me.id, { v: 9, k: 'accept', sign: evil.signPub, box: evil.boxPub, name: 'E' }, b.me.keys)
      await a.client.pull()
      expect([names(a)[0], roster(a.db).find((d) => d.id === b.me.id)!.sign]).toEqual(['Mona Secretname', b.me.keys.signPub])
    })

    it('a lost answer while joining: asked again, joined once', async () => {
      const s = service()
      const a = await first(s.http)
      const link = await invite(a)
      let lost = 0
      const http: Http = async (m, u, h, b) => {
        const r = await s.http(m, u, h, b)
        if (u.endsWith('/accept') && lost++ < 2) throw new Error('answer lost')
        return r
      }
      const b = await use(http, link, 'secret123', 'B')
      await sync(a, b, a)
      expect([lost, roster(a.db).map((d) => d.letter).join('')]).toEqual([3, 'AB'])
      add1(b, 'After')
      await sync(b, a)
      expect(names(a)).toContain('After')
    })

    it('everything that happens between the invitation and the joining arrives: work, a block, passwords', async () => {
      const s = service()
      const a = await first(s.http)
      const b = await add(s.http, a)
      const link = await invite(a)
      add1(a, 'Meanwhile A')
      add1(b, 'Meanwhile B')
      await sync(a, b, a)
      await a.client.block(b.me.id) // new sync key, also for the one who has not joined yet
      a.ks.v.users[0].wrapped = await wrapKey(a.mk, 'changed123')
      add1(a, 'After the block')
      await a.client.run()
      const c = await use(s.http, link, 'secret123', 'C')
      await sync(c, a, c)
      expect(names(c).sort()).toEqual(names(a).sort())
      expect(names(c)).toContain('After the block')
      expect(await unwrapKey(c.ks.v.users[0].wrapped, 'changed123')).toBeTruthy()
      add1(c, 'From C')
      await sync(c, a)
      expect(names(a)).toContain('From C')
    })

    it('only the chosen people can log in on a PC, also later, and others\' passwords never reach it', async () => {
      const s = service()
      const a = await first(s.http)
      a.ks.v.users.push({ id: 50, username: 'nour', wrapped: await wrapKey(a.mk, 'nourpass1') })
      a.db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (50,'nour','Nour','staff','now')").run()
      const b = await add(s.http, a, 'Nour laptop', [50])
      expect(b.ks.v.users.map((u) => u.id)).toEqual([50])
      expect(await unwrapKey(b.ks.v.recovery, 'CODE')).toBe(null) // the recovery code does not open it there
      a.ks.v.users[0].wrapped = await wrapKey(a.mk, 'newpass123')
      a.ks.v.recovery = await wrapKey(a.mk, 'NEWCODE')
      a.ks.v.users[1].wrapped = await wrapKey(a.mk, 'nourpass2')
      await sync(a, b, a)
      expect(b.ks.v.users.map((u) => u.id)).toEqual([50])
      expect(await unwrapKey(b.ks.v.users[0].wrapped, 'nourpass2')).toBeTruthy()
      // The limited PC never overwrites the clinic's recovery code.
      expect(await unwrapKey(a.ks.v.recovery, 'NEWCODE')).toBeTruthy()
      await a.client.setUsers(b.me.id, [1])
      await sync(b, a, b)
      expect(b.ks.v.users.map((u) => u.id)).toEqual([1])
      await a.client.setUsers(b.me.id, null)
      await sync(b, a, b)
      expect(b.ks.v.users.map((u) => u.id).sort()).toEqual([1, 50])
      expect(await unwrapKey(b.ks.v.recovery, 'NEWCODE')).toBeTruthy()
    })
  })

  describe('a laptop only staff use, with a changed app', () => {
    const setup = async () => {
      const s = service()
      const a = await first(s.http)
      a.db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (50,'nour','Nour','staff','now')").run()
      a.ks.v.users.push({ id: 50, username: 'nour', wrapped: await wrapKey(a.mk, 'nourpass1') })
      const b = await add(s.http, a, 'Nour laptop', [50])
      await sync(a, b, a)
      return { s, a, b }
    }
    it('cannot make itself admin, change settings, or rewrite the activity log', async () => {
      const { a, b } = await setup()
      const log = a.db.prepare("SELECT count(*) AS c FROM audit_log").get()
      b.db.prepare("UPDATE users SET role = 'admin' WHERE id = 50").run()
      b.db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (10000000077,'evil','E','admin','now')").run()
      b.db.prepare("INSERT INTO settings(key, value) VALUES ('clinicName', '\"Evil\"') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run()
      b.db.prepare("UPDATE audit_log SET details = 'changed'").run()
      b.db.prepare("UPDATE users SET notice_read = 'zz' WHERE id = 50").run()
      const p = add1(b, 'Real patient')
      await b.client.push()
      await a.client.pull()
      expect(a.db.prepare('SELECT role, notice_read FROM users WHERE id = 50').get()).toEqual({ role: 'staff', notice_read: 'zz' })
      expect(a.db.prepare("SELECT 1 FROM users WHERE username = 'evil'").get()).toBeUndefined()
      expect(a.db.prepare("SELECT 1 FROM settings WHERE value LIKE '%Evil%'").get()).toBeUndefined()
      expect(a.db.prepare("SELECT 1 FROM audit_log WHERE details = 'changed'").get()).toBeUndefined()
      expect(log).toBeTruthy()
      expect(a.db.prepare('SELECT 1 FROM patients WHERE id = ?').get(p)).toBeTruthy() // its normal work still arrives
    })
    it("cannot put in a password for the doctor, or the recovery code; its own password works", async () => {
      const { a, b } = await setup()
      b.ks.v.users.push({ id: 1, username: 'doc', wrapped: await wrapKey(b.mk, 'hacked123') })
      b.ks.v.users.find((u) => u.id === 50)!.wrapped = await wrapKey(b.mk, 'nournew12')
      b.db.prepare("DELETE FROM sync_state WHERE k = 'norecovery'").run()
      await b.client.push()
      await a.client.pull()
      expect(await unwrapKey(a.ks.v.users.find((u) => u.id === 1)!.wrapped, 'secret123')).toBeTruthy()
      expect(await unwrapKey(a.ks.v.users.find((u) => u.id === 1)!.wrapped, 'hacked123')).toBe(null)
      expect(await unwrapKey(a.ks.v.users.find((u) => u.id === 50)!.wrapped, 'nournew12')).toBeTruthy()
      expect(await unwrapKey(a.ks.v.recovery, 'CODE')).toBeTruthy()
    })
    it('cannot rename, block, add or restore: the service refuses, and the others ignore it', async () => {
      const { a, b } = await setup()
      for (const x of [() => b.client.block(a.me.id), () => b.client.invite(50, false, 'x'), () => b.client.publishRestore(), () => b.client.req('POST', '/limit', {}, Buffer.from('{}')), () => b.client.req('POST', '/device', {}, Buffer.from('{}'))])
        await expect(x()).rejects.toThrow('limited')
      const before = roster(a.db)
      await b.client.rename(a.me.id, 'Hacked')
      await b.client.send({ v: 8, k: 'restore', gen: 99, blob: 'snap-x', key: 'ab' } as never)
      await b.client.send({ v: 8, k: 'epoch', n: 7, keys: {} } as never)
      await a.client.pull()
      expect(roster(a.db)).toEqual(before)
      expect(a.replaced.length).toBe(0)
    })
    it('when its person becomes an admin it may; when that ends it may not', async () => {
      const { a, b } = await setup()
      a.db.prepare("UPDATE users SET role = 'admin' WHERE id = 50").run()
      await sync(a, b)
      await expect(b.client.invite(50, false, 'x')).resolves.toBeTruthy()
      a.db.prepare("UPDATE users SET role = 'staff' WHERE id = 50").run()
      await sync(a, b)
      await expect(b.client.invite(50, false, 'x')).rejects.toThrow('limited')
    })
  })

  it('an old message about a laptop, sent again by the service, changes nothing', async () => {
    const s = service()
    const a = await first(s.http)
    a.db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (50,'nour','Nour','staff','now')").run()
    const b = await add(s.http, a)
    const c = await add(s.http, a, 'C')
    const from = (s.db.prepare("SELECT v FROM meta WHERE k = 'top'").get() as { v: string }).v
    await a.client.setUsers(c.me.id, null)
    const old = s.db.prepare('SELECT * FROM msgs WHERE seq > ? AND dev = ? ORDER BY seq LIMIT 1').get(Number(from), a.me.id) as { dev: string; body: Buffer; size: number }
    await a.client.setUsers(c.me.id, [1])
    await sync(b)
    expect(roster(b.db).find((d) => d.id === c.me.id)!.users).toEqual([1])
    const seq = Number((s.db.prepare("SELECT v FROM meta WHERE k = 'top'").get() as { v: string }).v) + 1
    s.db.prepare('INSERT INTO msgs(seq, id, dev, at, size, body) VALUES (?,?,?,?,?,?)').run(seq, randomId(), old.dev, 1, old.size, old.body)
    s.db.prepare("UPDATE meta SET v = ? WHERE k = 'top'").run(String(seq))
    await b.client.pull()
    expect(Number(getState(b.db, 'cursor'))).toBe(seq)
    expect(roster(b.db).find((d) => d.id === c.me.id)!.users).toEqual([1])
  })

  it('two admins invite at the same moment: never the same letter', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    const links = await Promise.all([invite(a), invite(b)])
    const got = await Promise.all(links.map((l, i) => use(s.http, l, 'secret123', 'N' + i)))
    expect(got.map((x) => x.me.letter).sort()).toEqual(['C', 'D'])
    await sync(a, b, a)
    expect(roster(a.db).map((d) => d.letter).join('')).toBe('ABCD')
    expect(roster(b.db).map((d) => d.letter).join('')).toBe('ABCD')
  })

  it('who is connected and logged in: readable for the laptops, not for the service', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a)
    const note = b.client.hereNote(50, '0.6.0')
    s.relay().note(b.me.id, note)
    s.st.on.add(b.me.id)
    let x = (await a.client.status()).devices.find((d) => d.id === b.me.id)!
    expect(x.connected).toBe(true)
    expect(a.client.readNote(b.me.id, x.note!)).toMatchObject({ user: 50, version: '0.6.0', check: null })
    expect(Buffer.from(note, 'base64').includes(Buffer.from('0.6.0'))).toBe(false)
    expect(a.client.readNote(a.me.id, x.note!)).toBe(null) // not somebody else's
    expect(a.client.readNote(b.me.id, 'rubbish')).toBe(null)
    const other = packMessage({ v: 8, k: 'want', files: [] }, { clinic: b.me.clinic, dev: b.me.id, id: randomId(), epoch: 0, key: Buffer.from(JSON.parse(getState(b.db, 'epochs')!)[0], 'hex'), keys: b.me.keys })
    expect(a.client.readNote(b.me.id, other.toString('base64'))).toBe(null) // another message is not a note
    s.relay().note(b.me.id, 'x'.repeat(5000)) // too big: not taken
    expect((await a.client.status()).devices.find((d) => d.id === b.me.id)!.note).toBe(note)
    s.st.on.clear()
    x = (await a.client.status()).devices.find((d) => d.id === b.me.id)!
    expect([x.connected, a.client.readNote(b.me.id, x.note!)!.user]).toEqual([false, 50])
  })

  it('the note also says what data a laptop has: the same codes on both once they have everything', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a, b)
    const check = { fp: fingerprint(b.db), cur: Number(getState(b.db, 'cursor')), w: waiting(b.db) }
    s.relay().note(b.me.id, b.client.hereNote(50, '1.7.0', check))
    const got = a.client.readNote(b.me.id, (await a.client.status()).devices.find((d) => d.id === b.me.id)!.note!)!
    expect(got.check).toEqual(check)
    expect(got.check!.fp.h).toBe(fingerprint(a.db).h)
  })

  it('a change is handed over on the open line and taken at once, in order only', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a, b)
    s.st.live.length = 0
    add1(b, 'Live one')
    await b.client.push()
    const msg = s.st.live.find((x) => x.startsWith('msg:'))!
    expect(s.st.live.indexOf(msg)).toBeLessThan(s.st.live.indexOf('new')) // older apps still hear \"new\"
    const m = JSON.parse(msg.slice(4)) as { seq: number; dev: string; body: string }
    expect(Buffer.from(m.body, 'base64').includes(Buffer.from('Live one'))).toBe(false) // still encrypted
    expect(await a.client.takeLive({ ...m, seq: m.seq + 3 })).toBe(false) // one missing before it: the normal way
    expect(names(a)).not.toContain('Live one')
    const calls = s.st.calls
    expect(await a.client.takeLive(m)).toBe(true)
    expect(s.st.calls).toBe(calls) // no round trip
    expect(names(a)).toContain('Live one')
    expect(await a.client.takeLive(m)).toBe(true) // twice changes nothing
    expect(names(a).filter((x) => x === 'Live one').length).toBe(1)
    await sync(a, b)
    expect(fingerprint(a.db).h).toBe(fingerprint(b.db).h)
  })

  it('a change sent on the open line is stored once, like a normal upload, and refused for a blocked laptop', async () => {
    const s = service()
    const a = await first(s.http)
    const b = await add(s.http, a)
    await sync(a, b)
    let sent: { id: string; body: Buffer } | null = null
    ;(b.client as unknown as { o: { live: (id: string, body: Buffer) => Promise<number | null> } }).o.live = async (id, body) => {
      sent = { id, body }
      return s.relay().livePush(b.me.id, id, new Uint8Array(body)).seq ?? null
    }
    add1(b, 'Sent live')
    const calls = s.st.calls
    await b.client.push()
    expect(s.st.calls).toBe(calls) // no request of its own
    const again = s.relay().livePush(b.me.id, sent!.id, new Uint8Array(sent!.body))
    await sync(a)
    expect(names(a).filter((x) => x === 'Sent live').length).toBe(1)
    expect(again.seq).toBeGreaterThan(0) // the same id again: the same message, not a second one
    expect(s.relay().livePush('f'.repeat(32), sent!.id, new Uint8Array(sent!.body)).error).toBe('blocked') // not a laptop of the clinic
    await a.client.block(b.me.id)
    expect(s.relay().livePush(b.me.id, randomId(), new Uint8Array(sent!.body)).error).toBe('blocked')
  })

  it('an unknown clinic id costs the service nothing', async () => {
    const s = service()
    expect((await s.http('GET', `http://localhost/c/${randomId()}/pull?after=0`, {})).status).toBe(404)
    expect((s.db.prepare("SELECT count(*) AS c FROM sqlite_master").get() as { c: number }).c).toBe(0)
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
    expect(readSetup(' https://sync.example.dev/#abc/+=1 ')).toEqual({ url: 'https://sync.example.dev', setupKey: 'abc/+=1' })
    expect(readSetup('sync.example.dev#k')).toEqual({ url: 'https://sync.example.dev', setupKey: 'k' })
    for (const x of ['', 'abc', 'https://sync.example.dev', 'https://sync.example.dev/#']) expect(() => readSetup(x)).toThrow('bad_setup')
    expect(() => readSetup('http://example.com/#k')).toThrow('https_only')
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
      // The test runner must be heard from now and then.
      if (i % 10 === 0) await new Promise((r) => setTimeout(r, 0))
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
  }, 300_000)
})
