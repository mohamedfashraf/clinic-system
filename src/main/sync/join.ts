import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { openEncrypted, migrate, MIGRATIONS, type DB } from '../db'
import { BLOCK } from '../ids'
import type { Keystore } from '../keystore'
import { unwrapKey } from '../crypto'
import { acceptDevice, getState, KEEP_STATE, roster, SCHEMA, setState, signed, SyncError, type Device, type Http, type Identity } from './client'
import { inviteKeys, makeKeys, packMessage, randomId, seal, sign, unseal } from './crypto'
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

/** An invitation: where the service is, which clinic, and after # the secret (a browser would never send that part). */
export const inviteLink = (me: Pick<Identity, 'url' | 'clinic'>, secret: string): string => `${me.url}/j/${me.clinic}#${secret}`

export function readInvite(text: string): { url: string; clinic: string; secret: string } {
  const m = /((?:https?:\/\/)?[a-z0-9.-]+(?::\d+)?)\/j\/([0-9a-f]{32})#([0-9a-f]{32})(?![0-9a-f])/i.exec(text.trim())
  if (!m) throw new SyncError('bad_invite')
  return { url: cleanUrl(m[1]), clinic: m[2].toLowerCase(), secret: m[3].toLowerCase() }
}

/** An invitation found in some text (the clipboard), written the way the app makes them, or null. */
export function findInvite(text: string): string | null {
  try {
    const { url, clinic, secret } = readInvite(text)
    return `${url}/j/${clinic}#${secret}`
  } catch {
    return null
  }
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
  username: string
  keystore: Keystore
}

/**
 * New laptop: fetch the package, open it with the invitation, open the master key with the person's password, and only
 * then use the invitation up. A wrong password changes nothing.
 */
export async function joinClinic(http: Http, o: { invite: string; password: string; name: string; dbFile: string }): Promise<Joined> {
  const { url, clinic, secret } = readInvite(o.invite)
  const inv = inviteKeys(secret, clinic)
  const now = Number((await ask(http, 'GET', `${url}/c/${clinic}/time`)).now)
  if (!Number.isFinite(now)) throw new SyncError('not_a_service')
  const offset = now - Date.now()
  const guest = { url, clinic, id: inv.id, keys: inv.keys }
  const chunks: Buffer[] = []
  for (let i = 0, parts = 1; i < parts; i++) {
    const s = signed(guest, 'GET', '/blob', { name: 'inv-' + inv.id, part: String(i) }, Buffer.alloc(0), Date.now() + offset)
    const r = await http('GET', s.url, s.headers)
    if (r.status >= 400) {
      const code = String(body(r).error ?? 'http_' + r.status)
      throw new SyncError(['blocked', 'unsigned', 'no_clinic', 'no_blob', 'no_part'].includes(code) ? 'invite_over' : code)
    }
    parts = r.body.readUInt32BE(0)
    chunks.push(r.body.subarray(4))
  }
  const all = unseal(inv.pack, Buffer.concat(chunks), 'blob|inv-' + inv.id)
  const n = all.readUInt32BE(0)
  const p = JSON.parse(all.subarray(4, 4 + n).toString('utf8')) as { user: number; no: number; letter: string; keystore: Keystore }
  const login = p.keystore.users.find((u) => u.id === p.user)
  const mk = login ? await unwrapKey(login.wrapped, o.password) : null
  if (!login || !mk) throw new SyncError('wrong_password')
  const me: Identity = { url, clinic, id: inv.id, no: p.no, letter: p.letter, name: o.name.trim().slice(0, 40) || 'Laptop', keys: { ...makeKeys(), old: { boxPub: inv.keys.boxPub, boxPriv: inv.keys.boxPriv } } }
  const clear = (): void => ['', '-wal', '-shm', '-journal'].forEach((x) => rmSync(o.dbFile + x, { force: true }))
  clear()
  writeFileSync(o.dbFile, all.subarray(4 + n))
  const db = openEncrypted(o.dbFile, mk)
  try {
    if ((db.pragma('user_version', { simple: true }) as number) > MIGRATIONS.length) throw new SyncError('update_needed')
    migrate(db)
    if (db.pragma('quick_check', { simple: true }) !== 'ok') throw new SyncError('bad_copy')
    if (!roster(db).some((d) => d.id === me.id && d.pending)) throw new SyncError('bad_copy')
    becomeDevice(db, me)
    const mine = { sign: me.keys.signPub, box: me.keys.boxPub, name: me.name }
    acceptDevice(db, me.id, mine)
    const keys = JSON.parse(getState(db, 'epochs') ?? '{}') as Record<string, string>
    const epoch = Math.max(...Object.keys(keys).map(Number))
    const id = randomId()
    const msg = packMessage({ v: SCHEMA, k: 'accept', ...mine }, { clinic, dev: me.id, id, epoch, key: Buffer.from(keys[String(epoch)], 'hex'), keys: inv.keys })
    const data = Buffer.from(JSON.stringify({ pub: me.keys.signPub, id, msg: msg.toString('base64') }))
    // The answer can get lost: asking again with the same keys is safe.
    for (let i = 0; ; i++) {
      try {
        const s = signed(guest, 'POST', '/accept', {}, data, Date.now() + offset)
        const r = await http('POST', s.url, s.headers, data)
        if (r.status >= 400) throw new SyncError(body(r).error === 'blocked' ? 'invite_over' : String(body(r).error ?? 'http_' + r.status))
        break
      } catch (e) {
        if (e instanceof SyncError || i >= 4) throw e
        await new Promise((r) => setTimeout(r, 300 * (i + 1)))
      }
    }
  } catch (e) {
    db.close()
    clear()
    throw e
  }
  db.close()
  const done = Buffer.from(JSON.stringify({ name: 'inv-' + me.id }))
  const s = signed(me, 'POST', '/gotblob', {}, done, Date.now() + offset)
  await http('POST', s.url, s.headers, done).catch(() => {})
  return { me, mk, username: login.username, keystore: { ...p.keystore, failed: {} } }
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
