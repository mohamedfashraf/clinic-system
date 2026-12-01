import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { openEncrypted, migrate, MIGRATIONS, type DB } from '../db'
import { BLOCK } from '../ids'
import type { Keystore } from '../keystore'
import { getState, KEEP_STATE, setState, signed, SyncError, type Device, type Http, type Identity } from './client'
import { commitment, joinNumber, makeKeys, randomId, seal, sign, unseal, unwrapMine, wrapFor, type Claim, type Reveal } from './crypto'
import { attachSync } from './log'

/** The address as typed -> "https://host". Plain http only on this PC (tests). */
export function cleanUrl(u: string): string {
  let t = u.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(t)) t = 'https://' + t
  const p = new URL(t)
  if (p.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(p.hostname)) throw new SyncError('https_only')
  return p.origin
}

/** The setup code of the first laptop: "https://address/#setup-key". Unlike the clinic link it IS a secret. */
export function readSetup(text: string): { url: string; setupKey: string } {
  const m = /^((?:https?:\/\/)?[a-z0-9.-]+(?::\d+)?)\/?#(\S+)$/i.exec(text.trim())
  if (!m) throw new SyncError('bad_setup')
  return { url: cleanUrl(m[1]), setupKey: m[2] }
}

/** The clinic link: where the service is and which clinic. It is not a secret: joining needs an admin's approval. */
export const clinicLink = (me: Pick<Identity, 'url' | 'clinic'>): string => `${me.url}/j/${me.clinic}`

export function readLink(text: string): { url: string; clinic: string } {
  const m = /((?:https?:\/\/)?[a-z0-9.-]+(?::\d+)?)\/j\/([0-9a-f]{32})/i.exec(text.trim())
  if (!m) throw new SyncError('bad_link')
  return { url: cleanUrl(m[1]), clinic: m[2].toLowerCase() }
}

// ---------- this laptop's identity (sync.json), encrypted with the master key ----------
export function saveIdentity(file: string, me: Identity, mk: Buffer): void {
  const { keys, ...open } = me
  writeFileSync(file + '.part', JSON.stringify({ ...open, sealed: seal(mk, Buffer.from(JSON.stringify(keys)), 'identity|' + me.id).toString('hex') }, null, 2))
  renameSync(file + '.part', file)
}

export function loadIdentity(file: string, mk: Buffer): Identity | null {
  if (!existsSync(file)) return null
  try {
    const { sealed, ...open } = JSON.parse(readFileSync(file, 'utf8')) as Omit<Identity, 'keys'> & { sealed: string }
    return { ...open, keys: JSON.parse(unseal(mk, Buffer.from(sealed, 'hex'), 'identity|' + open.id).toString('utf8')) as Identity['keys'] }
  } catch {
    return null
  }
}

const body = (r: { body: Buffer }): Record<string, unknown> => {
  try {
    return JSON.parse(r.body.toString('utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}
async function ask(http: Http, method: string, url: string, headers: Record<string, string> = {}, data?: Buffer): Promise<Record<string, unknown>> {
  const r = await http(method, url, headers, data)
  if (r.status >= 400) throw new SyncError(String(body(r).error ?? 'http_' + r.status))
  return body(r)
}

/** Turn sync on: this laptop becomes the first of a new clinic on the service. */
export async function createClinic(db: DB, http: Http, o: { url: string; setupKey: string; name: string }): Promise<Identity> {
  const url = cleanUrl(o.url)
  const dev = db.prepare('SELECT no, letter FROM device').get() as { no: number; letter: string }
  const me: Identity = { url, clinic: randomId(), id: randomId(), no: dev.no, letter: dev.letter, name: o.name.trim().slice(0, 40) || 'Laptop', keys: makeKeys() }
  await ask(http, 'POST', `${url}/c/${me.clinic}/create`, { 'x-setup': o.setupKey.trim() }, Buffer.from(JSON.stringify({ id: me.id, pub: me.keys.signPub, sig: sign(me.keys, 'create\n' + me.id), no: me.no })))
  const self: Device = { id: me.id, no: me.no, letter: me.letter, name: me.name, sign: me.keys.signPub, box: me.keys.boxPub, blocked: false, users: null }
  db.transaction(() => {
    setState(db, 'roster', JSON.stringify([self]))
    setState(db, 'epochs', JSON.stringify({ 0: randomId() + randomId() }))
    setState(db, 'cursor', '0')
    db.prepare('DELETE FROM sync_out').run()
    db.prepare('UPDATE device SET sync = 1').run()
  })()
  attachSync(db)
  return me
}

export interface Joined {
  me: Identity
  mk: Buffer
  keystore: Keystore
}

/** New laptop: promise our keys, get the admin's random part, show our keys and the number, and wait for the approval. */
export async function joinClinic(http: Http, o: {
  link: string
  username: string
  name: string
  dbFile: string
  wait: (ms: number) => Promise<void>
  timeoutMs?: number
  onStep?: (step: 'asked' | 'number' | 'downloading', number?: string) => void
  cancelled?: () => boolean
}): Promise<Joined> {
  const { url, clinic } = readLink(o.link)
  const me: Identity = { url, clinic, id: randomId(), no: 0, letter: '', name: o.name.trim().slice(0, 40) || 'Laptop', keys: makeKeys() }
  const reveal: Reveal = { id: me.id, sign: me.keys.signPub, box: me.keys.boxPub, nonce: randomId() + randomId(), name: me.name, username: o.username.trim().slice(0, 40) }
  const base = `${url}/c/${clinic}/join`
  const id = me.id
  await ask(http, 'POST', `${base}/ask?id=${id}`, {}, Buffer.from(JSON.stringify({ commitment: commitment(reveal) })))
  o.onStep?.('asked')
  type Reply = { mk: string; no: number; letter: string; keystore: Keystore; blob: string; key: string }
  const until = Date.now() + (o.timeoutMs ?? 10 * 60_000)
  let claim: Claim | null = null
  let got: Reply | null = null
  while (!got) {
    if (o.cancelled?.()) throw new SyncError('cancelled')
    if (Date.now() > until) throw new SyncError('join_timeout')
    const r = await ask(http, 'GET', `${base}/state?id=${id}`)
    if (!claim && r.claim) {
      claim = JSON.parse(String(r.claim)) as Claim
      await ask(http, 'POST', `${base}/reveal?id=${id}`, {}, Buffer.from(JSON.stringify({ reveal: wrapFor(claim.box, Buffer.from(JSON.stringify(reveal)), 'reveal|' + id) })))
      o.onStep?.('number', joinNumber(clinic, reveal, claim))
    }
    if (claim && r.reply) got = JSON.parse(unwrapMine(me.keys, String(r.reply), `reply|${clinic}|${id}`).toString('utf8')) as Reply
    else await o.wait(1500)
  }
  const reply: Reply = got
  o.onStep?.('downloading')
  me.no = reply.no
  me.letter = reply.letter
  const mk = Buffer.from(reply.mk, 'hex')
  const t = await ask(http, 'GET', `${url}/c/${clinic}/time`)
  const offset = Number(t.now) - Date.now()
  const chunks: Buffer[] = []
  for (let i = 0, parts = 1; i < parts; i++) {
    const s = signed(me, 'GET', '/blob', { name: reply.blob, part: String(i) }, Buffer.alloc(0), Date.now() + offset)
    const r = await http('GET', s.url, s.headers)
    if (r.status >= 400) throw new SyncError(String(body(r).error ?? 'http_' + r.status))
    parts = r.body.readUInt32BE(0)
    chunks.push(r.body.subarray(4))
  }
  const file = unseal(Buffer.from(reply.key, 'hex'), Buffer.concat(chunks), 'blob|' + reply.blob)
  for (const x of ['', '-wal', '-shm', '-journal']) rmSync(o.dbFile + x, { force: true })
  writeFileSync(o.dbFile, file)
  const db = openEncrypted(o.dbFile, mk)
  try {
    if ((db.pragma('user_version', { simple: true }) as number) > MIGRATIONS.length) throw new SyncError('update_needed')
    migrate(db)
    if (db.pragma('quick_check', { simple: true }) !== 'ok') throw new SyncError('bad_copy')
    becomeDevice(db, me)
  } catch (e) {
    db.close()
    rmSync(o.dbFile, { force: true })
    throw e
  }
  db.close()
  const s = signed(me, 'POST', '/gotblob', {}, Buffer.from(JSON.stringify({ name: reply.blob })), Date.now() + offset)
  await http('POST', s.url, s.headers, Buffer.from(JSON.stringify({ name: reply.blob }))).catch(() => {})
  return { me, mk, keystore: { ...reply.keystore, failed: {} } }
}

/** A database copied from another laptop becomes this laptop's: its number, its letter, its own block of ids. */
export function becomeDevice(db: DB, me: Pick<Identity, 'no' | 'letter'>): void {
  db.transaction(() => {
    db.prepare('UPDATE device SET no = ?, letter = ?, sync = 1').run(me.no, me.letter)
    for (const r of db.prepare('SELECT tbl FROM id_seq').all() as { tbl: string }[]) {
      const top = (db.prepare(`SELECT MAX(id) AS m FROM ${r.tbl} WHERE id >= ? AND id < ?`).get(me.no * BLOCK, (me.no + 1) * BLOCK) as { m: number | null }).m
      db.prepare('UPDATE id_seq SET next = ? WHERE tbl = ?').run(Math.max((top ?? 0) + 1, me.no * BLOCK + 1), r.tbl)
    }
    db.prepare('DELETE FROM sync_out').run()
    db.prepare("DELETE FROM sync_state WHERE k LIKE 'up:%' OR k = 'publish'").run()
    db.prepare("DELETE FROM email_queue").run()
    db.prepare("UPDATE receipts SET file_path = ''").run()
  })()
}

/** What this laptop must keep when its database is replaced. */
export interface Keep {
  state: Record<string, string>
  seq: { tbl: string; next: number }[]
  files: { k: string; v: string }[]
}
export function keepOf(db: DB): Keep {
  return {
    state: Object.fromEntries(KEEP_STATE.map((k) => [k, getState(db, k)]).filter(([, v]) => v !== null)) as Record<string, string>,
    seq: db.prepare('SELECT tbl, next FROM id_seq').all() as Keep['seq'],
    files: db.prepare("SELECT k, v FROM sync_state WHERE k LIKE 'file:%'").all() as Keep['files']
  }
}

/** Put it back into the new database. Counters never go back, so no id or file number is given twice. */
export function applyKeep(db: DB, me: Pick<Identity, 'no' | 'letter'>, keep: Keep): void {
  becomeDevice(db, me)
  db.transaction(() => {
    for (const [k, v] of Object.entries(keep.state)) setState(db, k, v)
    for (const s of keep.seq) db.prepare('UPDATE id_seq SET next = MAX(next, ?) WHERE tbl = ?').run(s.next, s.tbl)
    for (const f of keep.files) if (Number(f.v) > Number(getState(db, f.k) ?? 0)) setState(db, f.k, f.v)
  })()
}
