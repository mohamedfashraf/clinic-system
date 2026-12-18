import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { MIGRATIONS, type DB } from '../db'
import type { Fingerprint } from './check'
import type { Keystore } from '../keystore'
import { HLC, observe, tick, quietly } from './clock'
import { inviteKeys, openMessage, packMessage, randomId, readHead, seal, sha, sign, unseal, unwrapMine, wrapFor, type Keys } from './crypto'
import { randomKey, wrapKey } from '../crypto'
import { pending, sent, waiting, type Op } from './log'
import { applyOps, checkOps } from './merge'

/*
 * The conversation with the service: send what changed here, take what changed elsewhere, exchange photos. It can stop at
 * any point (no internet, power cut) and continue later: a change leaves the outbox only when the service has it, and the
 * position in the inbox moves in the same transaction that applies a message.
 */

export interface Device {
  id: string
  no: number
  letter: string
  name: string
  sign: string
  box: string
  blocked: boolean
  /** Who may log in on it (user ids). Null = everyone. */
  users?: number[] | null
  /** An invitation nobody used yet, and until when it works. Its keys come from the invitation itself. */
  pending?: boolean
  exp?: number
  /** When this was written: an older copy, sent again by the service, changes nothing. */
  h?: string
}

/** Who this laptop is. Kept outside the database, so restoring a backup can't make a twin of it. */
export interface Identity {
  url: string
  clinic: string
  id: string
  no: number
  letter: string
  name: string
  keys: Keys
}

export interface HttpRes {
  status: number
  body: Buffer
}
/** One request to the service. Throws when it can't be reached. */
export type Http = (method: string, url: string, headers: Record<string, string>, body?: Buffer) => Promise<HttpRes>

export class SyncError extends Error {
  constructor(public code: string) {
    super(code)
  }
}

export interface ClientOptions {
  db: DB
  me: Identity
  http: Http
  photosDir: string
  loadKeystore: () => Keystore | null
  saveKeystore: (k: Keystore) => void
  /** Tables that changed because of other laptops. */
  changed: (tables: Set<string>) => void
  /** Another laptop restored a backup for everyone. */
  replace: (dbFile: Buffer) => void
  /** Space for a copy of the database. */
  tmpFile: () => string
  /** Send on the open line when there is one: the message's number, or null to send it the normal way. */
  live?: (id: string, body: Buffer) => Promise<number | null>
}

export interface SyncUse {
  requests: number
  rows: number
}

/** Messages of this version of the app. Raised by one for the invitations: an older app waits until it is updated. */
export const SCHEMA = MIGRATIONS.length + 1
const PART = 1_000_000
const PHOTO = /^[0-9a-f-]{36}\.bin$/
const PUSH_BYTES = 900_000

type Msg =
  | { v: number; k: 'ops'; ops: Op[] }
  | { v: number; k: 'device'; device: Device }
  | { v: number; k: 'epoch'; n: number; keys: Record<string, string> }
  /** Passwords, encrypted for each laptop separately: one gets only the people who may log in on it. */
  | { v: number; k: 'login'; to: Record<string, string> }
  /** The invited PC shows its own keys; signed with the invitation's key. */
  | { v: number; k: 'accept'; sign: string; box: string; name: string }
  /** Not a message: the note on the open line (who is logged in here). */
  | { v: number; k: 'here'; user: number; version: string; at: number; check?: HereCheck }
  | { v: number; k: 'want'; files: string[] }
  | { v: number; k: 'restore'; gen: number; blob: string; key: string }

/** In the note: a summary of this laptop's shared data, and how far it has received (sync/check.ts). */
export interface HereCheck {
  fp: Fingerprint
  /** The last message of the service it has received. */
  cur: number
  /** Its changes not sent yet, plus received ones still waiting for what they belong to. */
  w: number
}

interface LoginRow {
  id: string
  h: string
  data: string
}

// ---------- small state, inside the encrypted database ----------
export function getState(db: DB, k: string): string | null {
  return (db.prepare('SELECT v FROM sync_state WHERE k = ?').get(k) as { v: string } | undefined)?.v ?? null
}
export function setState(db: DB, k: string, v: string): void {
  db.prepare('INSERT INTO sync_state(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v)
}
export const roster = (db: DB): Device[] => JSON.parse(getState(db, 'roster') ?? '[]') as Device[]
const epochs = (db: DB): Record<string, string> => JSON.parse(getState(db, 'epochs') ?? '{}') as Record<string, string>
const newest = (db: DB): number => Math.max(...Object.keys(epochs(db)).map(Number))

/** What must survive when the database is replaced by a restored one. */
export const KEEP_STATE = ['roster', 'epochs', 'cursor', 'gen', 'hlc', 'norecovery']

/** Headers and url of a signed request. */
export function signed(me: Pick<Identity, 'url' | 'clinic' | 'id' | 'keys'>, method: string, path: string, query: Record<string, string>, body: Buffer, now: number): { url: string; headers: Record<string, string> } {
  const q = new URLSearchParams(query).toString()
  const text = [method, path, q, String(now), sha(body)].join('\n')
  return { url: `${me.url}/c/${me.clinic}${path}${q ? '?' + q : ''}`, headers: { 'x-device': me.id, 'x-time': String(now), 'x-sig': sign(me.keys, text) } }
}

const jsonOf = (r: HttpRes): Record<string, unknown> => {
  try {
    return JSON.parse(r.body.toString('utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

export class SyncClient {
  /** The service's clock minus ours. */
  offset = 0
  skewWarned = false
  damaged = 0
  private asked = new Map<string, number>()

  constructor(private o: ClientOptions) {}

  private get db(): DB {
    return this.o.db
  }

  async req(method: string, path: string, query: Record<string, string> = {}, body: Buffer = Buffer.alloc(0), again = true): Promise<HttpRes> {
    const s = signed(this.o.me, method, path, query, body, Date.now() + this.offset)
    const r = await this.o.http(method, s.url, s.headers, method === 'GET' ? undefined : body)
    if (r.status >= 400) {
      const e = String(jsonOf(r).error ?? 'http_' + r.status)
      // The clock is compared only now and then: it may have jumped meanwhile (sleep, a time change). Compare, then once more.
      if (e === 'unsigned' && again) {
        await this.checkTime()
        this.timeChecked = Date.now()
        return this.req(method, path, query, body, false)
      }
      throw new SyncError(e)
    }
    return r
  }

  private timeChecked = 0

  async checkTime(): Promise<void> {
    const before = Date.now()
    const r = await this.o.http('GET', `${this.o.me.url}/c/${this.o.me.clinic}/time`, {})
    const now = Number(jsonOf(r).now)
    if (!Number.isFinite(now)) throw new SyncError('not_a_service')
    this.offset = Math.round(now - (before + Date.now()) / 2)
    this.skewWarned = Math.abs(this.offset) > 5 * 60_000
  }

  /** Send and receive until nothing is left. */
  async run(): Promise<void> {
    // The clock is compared now and then, not on every run: one round trip less each time something changes.
    if (Date.now() - this.timeChecked > 10 * 60_000) {
      await this.checkTime()
      this.timeChecked = Date.now()
    }
    await this.pull()
    // Received again at once only when something was sent (the others' answers to it).
    if (await this.push()) await this.pull()
    await this.photos()
    await this.tellLimits()
    await this.closeInvites()
  }

  /**
   * Somebody who may no longer log in must not use an invitation made before. And one that was never really used is
   * closed after its day, or the service would keep messages for it.
   */
  private async closeInvites(): Promise<void> {
    if (this.closing || this.staffOnly(roster(this.db).find((d) => d.id === this.o.me.id)!)) return
    const off = roster(this.db).filter((d) => d.pending && !d.blocked && ((d.exp ?? 0) < Date.now() + this.offset || (!!d.users?.length && d.users.every((u) => !this.db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(u)))))
    this.closing = true
    try {
      for (const d of off) await this.block(d.id)
    } finally {
      this.closing = false
    }
  }
  private closing = false

  /** The service must know which laptops only staff use: it refuses them what only admins may do. */
  private async tellLimits(): Promise<void> {
    const all = roster(this.db)
    if (this.staffOnly(all.find((d) => d.id === this.o.me.id)!)) return
    const want = JSON.stringify(all.filter((d) => !d.blocked && this.staffOnly(d)).map((d) => d.id))
    const was = getState(this.db, 'limits') ?? '[]'
    if (want === was) return
    const a = JSON.parse(want) as string[], b = JSON.parse(was) as string[]
    for (const id of new Set([...a, ...b])) if (a.includes(id) !== b.includes(id)) await this.req('POST', '/limit', {}, Buffer.from(JSON.stringify({ id, limited: a.includes(id) })))
    setState(this.db, 'limits', want)
  }

  /** Who is logged in here, readable and checkable only for the other laptops. */
  hereNote(user: number, version: string, check?: HereCheck): string {
    const epoch = newest(this.db)
    const m: Msg = { v: SCHEMA, k: 'here', user, version, at: Date.now() + this.offset, ...(check && { check }) }
    return packMessage(m, { clinic: this.o.me.clinic, dev: this.o.me.id, id: randomId(), epoch, key: Buffer.from(epochs(this.db)[String(epoch)], 'hex'), keys: this.o.me.keys }).toString('base64')
  }
  readNote(dev: string, note: string | null): { user: number; version: string; at: number; check: HereCheck | null } | null {
    const d = roster(this.db).find((x) => x.id === dev)
    if (!d || !note) return null
    const keys = epochs(this.db)
    try {
      const m = openMessage(Buffer.from(note, 'base64'), { clinic: this.o.me.clinic, dev, pub: d.sign, key: (e) => (keys[String(e)] ? Buffer.from(keys[String(e)], 'hex') : undefined) }) as Msg
      if (m.k !== 'here') return null
      const c = m.check
      const ok = !!c && typeof c.fp?.h === 'string' && typeof c.fp.t === 'object' && Number.isFinite(c.cur) && Number.isFinite(c.w)
      return { user: Number(m.user), version: String(m.version).slice(0, 30), at: Number(m.at) || 0, check: ok ? c! : null }
    } catch {
      return null
    }
  }

  // ---------- receive ----------

  async pull(): Promise<void> {
    for (;;) {
      const cursor = getState(this.db, 'cursor') ?? '0'
      const j = jsonOf(await this.req('GET', '/pull', { after: cursor })) as { msgs: { seq: number; dev: string; body: string }[]; more: boolean }
      const tables = new Set<string>()
      for (const m of j.msgs) {
        const raw = Buffer.from(m.body, 'base64')
        if (m.dev === this.o.me.id) {
          setState(this.db, 'cursor', String(m.seq))
          continue
        }
        for (const t of await this.receive(m.dev, raw, m.seq)) tables.add(t)
      }
      if (tables.size) this.o.changed(tables)
      if (!j.msgs.length) break
    }
  }

  /**
   * A message the service handed over on the open line, the moment it was sent. Taken only when it is the very next one;
   * otherwise false, and the normal way (pull) gets everything in order.
   */
  async takeLive(m: { seq: number; dev: string; body: string }): Promise<boolean> {
    const cursor = Number(getState(this.db, 'cursor') ?? 0)
    if (!Number.isInteger(m.seq) || typeof m.dev !== 'string' || typeof m.body !== 'string') return false
    if (m.seq <= cursor) return true
    if (m.seq !== cursor + 1) return false
    if (m.dev === this.o.me.id) {
      setState(this.db, 'cursor', String(m.seq))
      return true
    }
    const tables = await this.receive(m.dev, Buffer.from(m.body, 'base64'), m.seq)
    if (tables.size) this.o.changed(tables)
    return true
  }

  private async receive(dev: string, raw: Buffer, seq: number): Promise<Set<string>> {
    const none = new Set<string>()
    const skip = (): Set<string> => {
      setState(this.db, 'cursor', String(seq))
      return none
    }
    const from = roster(this.db).find((d) => d.id === dev)
    // Not one of ours, or blocked before it sent this: the service can't make us accept it.
    if (!from || from.blocked) return skip()
    const keys = epochs(this.db)
    let msg: Msg
    try {
      if (keys[String(readHead(raw).e)] === undefined) throw new SyncError('no_key')
      msg = openMessage(raw, { clinic: this.o.me.clinic, dev, pub: from.sign, key: (e) => Buffer.from(keys[String(e)], 'hex') }) as Msg
    } catch (e) {
      if (e instanceof SyncError) throw e
      this.damaged++
      return skip()
    }
    // Made by a newer version of the app: wait until this laptop is updated, nothing is lost.
    if (msg.v > SCHEMA) throw new SyncError('update_needed')
    const done = (): void => setState(this.db, 'cursor', String(seq))
    // An invitation can do one thing, once: say which PC used it.
    if (from.pending || msg.k === 'accept') {
      if (!from.pending || msg.k !== 'accept' || !/^[0-9a-f]{64}$/.test(msg.sign) || !/^[0-9a-f]{64}$/.test(msg.box)) return skip()
      this.db.transaction(() => {
        acceptDevice(this.db, dev, msg as { sign: string; box: string; name: string })
        done()
      })()
      return none
    }
    const staff = this.staffOnly(from)
    if (staff && ['device', 'epoch', 'restore'].includes(msg.k)) return skip()
    switch (msg.k) {
      case 'ops': {
        try {
          checkOps(this.db, msg.ops)
        } catch {
          this.damaged++
          return skip()
        }
        return applyOps(this.db, staff ? msg.ops.filter((o) => this.staffMay(o, from)) : msg.ops, done).tables
      }
      case 'device':
        this.db.transaction(() => {
          this.putDevice((msg as { device: Device }).device)
          done()
        })()
        this.keepOnlyAllowed()
        return none
      case 'epoch': {
        const mine = msg.keys[this.o.me.id]
        this.db.transaction(() => {
          if (mine) setState(this.db, 'epochs', JSON.stringify({ ...epochs(this.db), [msg.n]: unwrapMine(this.o.me.keys, mine, `epoch|${this.o.me.clinic}|${(msg as { n: number }).n}`).toString('hex') }))
          done()
        })()
        return none
      }
      case 'login':
        {
          const mine = msg.to[this.o.me.id]
          const rows = mine ? (JSON.parse(unwrapMine(this.o.me.keys, mine, `login|${this.o.me.clinic}|${dev}`).toString('utf8')) as LoginRow[]) : []
          if (mine) this.takeLogins(staff ? rows.filter((r) => r.id !== 'recovery' && from.users!.includes(Number(r.id))) : rows)
        }
        // From one person to another: the new one's password comes after the list.
        this.keepOnlyAllowed()
        done()
        return none
      case 'want':
        for (const f of msg.files.slice(0, 500)) if (PHOTO.test(f) && existsSync(join(this.o.photosDir, f))) setState(this.db, 'up:' + f, '1')
        done()
        return none
      case 'restore': {
        if (msg.gen <= Number(getState(this.db, 'gen') ?? 0)) return skip()
        const file = await this.getBlob(msg.blob, Buffer.from(msg.key, 'hex'))
        if (!file) throw new SyncError('snapshot_missing')
        setState(this.db, 'gen', String(msg.gen))
        done()
        this.o.replace(file)
        await this.req('POST', '/gotblob', {}, Buffer.from(JSON.stringify({ name: msg.blob })))
        throw new SyncError('restarting')
      }
    }
    return skip()
  }

  /** Only staff can log in on it: it may not manage laptops or users, even if someone changed the app on it. */
  private staffOnly(d: Device): boolean {
    return !!d.users && !d.users.some((id) => this.db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin'").get(id))
  }
  private staffMay(o: Op, d: Device): boolean {
    if (o.t === 'settings') return false
    if (o.t === 'audit_log') return o.o === 'i'
    if (o.t !== 'users') return true
    return o.o === 'u' && d.users!.includes(Number(o.r)) && Object.keys(o.d).every((k) => k === 'notice_read')
  }

  private putDevice(d: Device): void {
    const all = roster(this.db)
    const old = all.find((x) => x.id === d.id)
    if (d.h && !HLC.test(d.h)) return
    if (d.h) observe(this.db, d.h)
    if (old?.h && (d.h ?? '') <= old.h && !d.blocked) return
    // The keys of a laptop we know never change, and a blocked one stays blocked.
    const next = old ? { ...old, name: String(d.name).slice(0, 40), blocked: old.blocked || !!d.blocked, users: d.users === undefined ? old.users : d.users, h: d.h ?? old.h } : { ...d, blocked: !!d.blocked }
    setState(this.db, 'roster', JSON.stringify([...all.filter((x) => x.id !== d.id), next].sort((a, b) => a.no - b.no)))
  }

  // ---------- send ----------

  async send(m: Msg, epoch = newest(this.db)): Promise<void> {
    const id = randomId()
    const body = packMessage(m, { clinic: this.o.me.clinic, dev: this.o.me.id, id, epoch, key: Buffer.from(epochs(this.db)[String(epoch)], 'hex'), keys: this.o.me.keys })
    // The open line first; no answer in time: the normal way, with the same id, so it is never stored twice.
    if (this.o.live && (await this.o.live(id, body).catch(() => null)) !== null) return
    await this.req('POST', '/push', { id }, body)
  }

  /** Sends what waits here. True when something was sent. */
  async push(): Promise<boolean> {
    let any = await this.sendLogins()
    for (;;) {
      let { ops, upTo } = pending(this.db, 400)
      if (!ops.length) return any
      any = true
      // Big changes (a logo, long notes): fewer per message.
      while (ops.length > 1 && JSON.stringify(ops).length > PUSH_BYTES) ({ ops, upTo } = pending(this.db, Math.floor(ops.length / 2)))
      for (const o of ops) if (o.t === 'photos' && o.o === 'i' && PHOTO.test(String(o.d.file))) setState(this.db, 'up:' + String(o.d.file), '1')
      await this.send({ v: SCHEMA, k: 'ops', ops })
      // Until here the changes are still in the outbox: a crash sends them again, and receiving twice changes nothing.
      sent(this.db, upTo)
    }
  }

  // ---------- passwords: the key file is outside the database, so its rows travel as messages ----------

  private loginRows(ks: Keystore): { id: string; data: string }[] {
    return [
      ...ks.users.map((u) => ({ id: String(u.id), data: JSON.stringify(u) })),
      // A laptop that was limited has no real recovery code: it must never send its empty one to the others.
      ...(this.allowed() || getState(this.db, 'norecovery') ? [] : [{ id: 'recovery', data: JSON.stringify({ recovery: ks.recovery, devWrapped: ks.devWrapped, devEscrow: ks.devEscrow }) }])
    ]
  }

  /** Remember the key file as it is now, without sending it (everyone already has it). */
  markLoginsSent(): void {
    if (this.allowed()) setState(this.db, 'norecovery', '1')
    const ks = this.o.loadKeystore()
    if (ks) for (const r of this.loginRows(ks)) setState(this.db, 'login:' + r.id, JSON.stringify({ h: '', x: sha(Buffer.from(r.data)) }))
  }

  private async sendLogins(): Promise<boolean> {
    const ks = this.o.loadKeystore()
    if (!ks) return false
    const rows: LoginRow[] = []
    for (const r of this.loginRows(ks)) {
      const known = JSON.parse(getState(this.db, 'login:' + r.id) ?? '{}') as { x?: string }
      if (known.x !== sha(Buffer.from(r.data))) rows.push({ ...r, h: tick(this.db) })
    }
    if (!rows.length) return false
    await this.sendRows(rows)
    for (const r of rows) setState(this.db, 'login:' + r.id, JSON.stringify({ h: r.h, x: sha(Buffer.from(r.data)) }))
    return true
  }

  /** Who may log in on this laptop. Null = everyone. */
  private allowed(id = this.o.me.id): number[] | null {
    return roster(this.db).find((d) => d.id === id)?.users ?? null
  }

  private async sendRows(rows: LoginRow[], only?: string): Promise<void> {
    const to: Record<string, string> = {}
    for (const d of roster(this.db)) {
      if (d.blocked || stale(d) || d.id === this.o.me.id || (only && d.id !== only)) continue
      const mine = rows.filter((r) => (r.id === 'recovery' ? !d.users : !d.users || d.users.includes(Number(r.id))))
      if (mine.length) to[d.id] = wrapFor(d.box, Buffer.from(JSON.stringify(mine)), `login|${this.o.me.clinic}|${this.o.me.id}`)
    }
    if (Object.keys(to).length) await this.send({ v: SCHEMA, k: 'login', to })
  }

  /** Someone may no longer log in here: their password leaves this laptop. */
  private keepOnlyAllowed(): void {
    const ok = this.allowed()
    const ks = this.o.loadKeystore()
    if (!ok || !ks) return
    setState(this.db, 'norecovery', '1')
    const left = ks.users.filter((u) => ok.includes(u.id))
    if (!left.length || left.length === ks.users.length) return
    ks.users = left
    this.o.saveKeystore(ks)
  }

  private takeLogins(rows: LoginRow[]): void {
    const ks = this.o.loadKeystore()
    if (!ks) return
    let touched = false
    const ok = this.allowed()
    for (const r of rows) {
      if (ok && (r.id === 'recovery' || !ok.includes(Number(r.id)))) continue
      const known = JSON.parse(getState(this.db, 'login:' + r.id) ?? '{}') as { h?: string; x?: string }
      const mine = this.loginRows(ks).find((x) => x.id === r.id)
      // A change made here and not sent yet is newer than anything that arrives now.
      const unsent = mine && known.x !== undefined && known.x !== sha(Buffer.from(mine.data))
      if (unsent || (known.h ?? '') >= r.h) continue
      const v = JSON.parse(r.data) as Record<string, unknown>
      if (r.id === 'recovery') this.db.prepare("DELETE FROM sync_state WHERE k = 'norecovery'").run()
      if (r.id === 'recovery') Object.assign(ks, { recovery: v.recovery, devWrapped: v.devWrapped, devEscrow: v.devEscrow })
      else if (/^\d+$/.test(r.id) && Number(v.id) === Number(r.id)) ks.users = [...ks.users.filter((u) => String(u.id) !== r.id), v as unknown as Keystore['users'][number]]
      else continue
      setState(this.db, 'login:' + r.id, JSON.stringify({ h: r.h, x: sha(Buffer.from(r.data)) }))
      touched = true
    }
    // The username in the database is the one that counts (two laptops may have made the same one).
    for (const u of ks.users) {
      const row = this.db.prepare('SELECT username FROM users WHERE id = ?').get(u.id) as { username: string } | undefined
      if (row && row.username !== u.username) {
        u.username = row.username
        touched = true
      }
    }
    if (touched) this.o.saveKeystore(ks)
  }

  // ---------- files ----------

  private async putBlob(name: string, plain: Buffer, key: Buffer, only?: string): Promise<void> {
    const body = seal(key, plain, 'blob|' + name)
    const parts = Math.max(1, Math.ceil(body.length / PART))
    for (let i = 0; i < parts; i++) {
      const r = jsonOf(await this.req('PUT', '/blob', { name, part: String(i), parts: String(parts), ...(only ? { for: only } : {}) }, body.subarray(i * PART, (i + 1) * PART)))
      if (r.done) return
    }
  }

  private async getBlob(name: string, key: Buffer): Promise<Buffer | null> {
    const chunks: Buffer[] = []
    for (let i = 0, parts = 1; i < parts; i++) {
      let r: HttpRes
      try {
        r = await this.req('GET', '/blob', { name, part: String(i) })
      } catch (e) {
        if (e instanceof SyncError && (e.code === 'no_blob' || e.code === 'no_part')) return null
        throw e
      }
      parts = r.body.readUInt32BE(0)
      chunks.push(r.body.subarray(4))
    }
    return unseal(key, Buffer.concat(chunks), 'blob|' + name)
  }

  /** Photos never change: the first key of the clinic is enough for files, so any laptop can send them again. */
  private fileKey(): Buffer {
    const e = newest(this.db)
    return createHash('sha256').update('files|' + epochs(this.db)[String(e)]).digest()
  }

  private async photos(): Promise<void> {
    const up = (this.db.prepare("SELECT k FROM sync_state WHERE k LIKE 'up:%' LIMIT 20").all() as { k: string }[]).map((r) => r.k.slice(3))
    for (const f of up) {
      const path = join(this.o.photosDir, f)
      if (existsSync(path)) await this.putBlob(f, readFileSync(path), this.fileKey())
      this.db.prepare('DELETE FROM sync_state WHERE k = ?').run('up:' + f)
    }
    const rows = (this.db.prepare('SELECT file FROM photos').all() as { file: string }[]).map((r) => r.file).filter((f) => PHOTO.test(f) && !existsSync(join(this.o.photosDir, f)))
    const want: string[] = []
    let got = 0
    for (const f of rows.slice(0, 40)) {
      let data: Buffer | null = null
      try {
        data = await this.getBlob(f, this.fileKey())
      } catch (e) {
        if (e instanceof SyncError) throw e
        this.damaged++ // encrypted with an older key: ask for it again
        await this.req('POST', '/gotblob', {}, Buffer.from(JSON.stringify({ name: f })))
      }
      if (data) {
        mkdirSync(this.o.photosDir, { recursive: true })
        const part = join(this.o.photosDir, f + '.part')
        writeFileSync(part, data)
        renameSync(part, join(this.o.photosDir, f))
        await this.req('POST', '/gotblob', {}, Buffer.from(JSON.stringify({ name: f })))
        got++
      } else if ((this.asked.get(f) ?? 0) < Date.now() - 10 * 60_000) {
        want.push(f)
        this.asked.set(f, Date.now())
      }
    }
    if (want.length) await this.send({ v: SCHEMA, k: 'want', files: want })
    if (got) this.o.changed(new Set(['photos']))
  }

  missingPhotos(): number {
    return (this.db.prepare('SELECT file FROM photos').all() as { file: string }[]).filter((r) => PHOTO.test(r.file) && !existsSync(join(this.o.photosDir, r.file))).length
  }

  waiting(): number {
    return waiting(this.db)
  }

  // ---------- laptops ----------

  async status(): Promise<{ devices: { id: string; blocked: number; ack: number; seen: number; note?: string | null; connected?: boolean }[]; top: number; used: number; limit: number; today: SyncUse; perDay: SyncUse; now: number }> {
    return jsonOf(await this.req('GET', '/status')) as never
  }

  async rename(id: string, name: string): Promise<void> {
    const d = roster(this.db).find((x) => x.id === id)
    if (!d) throw new SyncError('not_found')
    const next = { ...d, name, h: tick(this.db) }
    await this.send({ v: SCHEMA, k: 'device', device: next })
    this.putDevice(next)
  }

  /** The service stops talking to it, and what comes next is encrypted with a key it never gets. */
  async block(id: string): Promise<void> {
    const d = roster(this.db).find((x) => x.id === id)
    if (!d || id === this.o.me.id) throw new SyncError('not_found')
    await this.run()
    await this.req('POST', '/block', {}, Buffer.from(JSON.stringify({ id })))
    const old = newest(this.db)
    const n = old + 1
    const key = Buffer.from(randomId() + randomId(), 'hex')
    const left = roster(this.db).filter((x) => x.id !== id && !x.blocked && !stale(x))
    const keys = Object.fromEntries(left.map((x) => [x.id, wrapFor(x.box, key, `epoch|${this.o.me.clinic}|${n}`)]))
    await this.send({ v: SCHEMA, k: 'epoch', n, keys }, old)
    setState(this.db, 'epochs', JSON.stringify({ ...epochs(this.db), [n]: key.toString('hex') }))
    const next = { ...d, blocked: true, h: tick(this.db) }
    await this.send({ v: SCHEMA, k: 'device', device: next })
    this.putDevice(next)
  }

  /** Who may log in on a laptop. Their passwords are sent to it; the others' are removed from it. */
  async setUsers(id: string, users: number[] | null): Promise<void> {
    const d = roster(this.db).find((x) => x.id === id)
    const ks = this.o.loadKeystore()
    if (!d || !ks) throw new SyncError('not_found')
    await this.run()
    const next = { ...d, users, h: tick(this.db) }
    await this.send({ v: SCHEMA, k: 'device', device: next })
    this.putDevice(next)
    if (id === this.o.me.id) this.keepOnlyAllowed()
    else await this.sendRows(this.loginRows(ks).map((r) => ({ ...r, h: tick(this.db) })), id)
  }

  // ---------- invitations ----------

  /**
   * Everything one person needs to join with their own password: a place for their PC, and a package only the
   * invitation opens. The master key in it is still locked with the password. Returns the invitation's secret.
   */
  async invite(user: number, shared: boolean, name: string): Promise<{ secret: string; exp: number }> {
    const ks = this.o.loadKeystore()
    if (!ks?.users.some((u) => u.id === user)) throw new SyncError('no_login')
    // A laptop without the others' passwords has nothing to give to a shared one.
    if (shared && this.allowed()) throw new SyncError('limited')
    await this.run()
    const secret = randomId()
    const { id, keys, pack } = inviteKeys(secret, this.o.me.clinic)
    const users = shared ? null : [user]
    let no = Math.max(...roster(this.db).map((x) => x.no)) + 1
    let exp = 0
    for (let i = 0; ; i++) {
      try {
        const r = await this.req('POST', '/device', {}, Buffer.from(JSON.stringify({ id, pub: keys.signPub, from: Number(getState(this.db, 'cursor') ?? 0), no, limited: this.staffOnly({ users } as Device) })))
        exp = Number(jsonOf(r).exp) || 0
        break
      } catch (e) {
        // Another admin invited someone at this moment.
        if (!(e instanceof SyncError) || e.code !== 'no_taken' || i > 20) throw e
        no++
      }
    }
    const device: Device = { id, no, letter: letterOf(no), name, sign: keys.signPub, box: keys.boxPub, blocked: false, users, pending: true, exp, h: tick(this.db) }
    await this.send({ v: SCHEMA, k: 'device', device })
    this.putDevice(device)
    const keystore = shared ? ks : { ...ks, users: ks.users.filter((u) => u.id === user), recovery: await wrapKey(randomKey(), randomId()), devWrapped: undefined, devEscrow: undefined }
    const head = Buffer.from(JSON.stringify({ user, no, letter: device.letter, keystore: { ...keystore, failed: {} } }))
    const len = Buffer.alloc(4)
    len.writeUInt32BE(head.length)
    try {
      await this.putBlob('inv-' + id, Buffer.concat([len, head, this.copyDb()]), pack, id)
    } catch (e) {
      await this.block(id).catch(() => {})
      throw e
    }
    return { secret, exp }
  }

  /** Unused invitations for this person stop working. */
  async cancelInvites(user: number): Promise<void> {
    for (const d of roster(this.db).filter((x) => waits(x) && (x.users ?? []).includes(user))) await this.block(d.id)
  }

  /** The whole database as it is now, still encrypted with the master key. */
  private copyDb(): Buffer {
    const f = this.o.tmpFile()
    this.db.prepare('VACUUM INTO ?').run(f)
    return readFileSync(f)
  }

  // ---------- restoring a backup for everyone ----------

  /** This laptop's database was just replaced by a restored one (with KEEP_STATE carried over): give it to the others. */
  async publishRestore(): Promise<void> {
    await this.checkTime()
    const gen = Number(getState(this.db, 'gen') ?? 0) + 1
    setState(this.db, 'gen', String(gen))
    await this.req('POST', '/reset')
    const s = await this.status()
    setState(this.db, 'cursor', String(s.top))
    quietly(this.db, () => this.db.prepare('DELETE FROM sync_out').run())
    const key = Buffer.from(randomId() + randomId(), 'hex')
    const blob = `snap-${randomId()}`
    await this.putBlob(blob, this.copyDb(), key)
    await this.send({ v: SCHEMA, k: 'restore', gen, blob, key: key.toString('hex') })
  }
}

/** An invitation that still works / one that nobody used in time. */
export const waits = (d: Device): boolean => !!d.pending && !d.blocked && (d.exp ?? 0) > Date.now()
const stale = (d: Device): boolean => !!d.pending && (d.exp ?? 0) <= Date.now()

/** The invited PC takes the place of its invitation, with its own keys. */
export function acceptDevice(db: DB, id: string, k: { sign: string; box: string; name: string }): void {
  const all = roster(db)
  setState(db, 'roster', JSON.stringify(all.map((d) => (d.id === id ? { ...d, sign: k.sign, box: k.box, name: String(k.name).slice(0, 40) || d.name, pending: false, exp: undefined } : d))))
}

/** 0 -> A ... 25 -> Z, 26 -> AA... */
export function letterOf(no: number): string {
  return no < 26 ? String.fromCharCode(65 + no) : letterOf(Math.floor(no / 26) - 1) + String.fromCharCode(65 + (no % 26))
}
