/*
 * The mailbox between the laptops of one clinic. It stores only encrypted messages it cannot read, and deletes each one
 * when every laptop that is not blocked has received it.
 *
 * Every request is signed by a laptop's own key (Ed25519). What the laptops believe about each other does NOT come from
 * here: messages are signed end to end, so this service can delay or lose them, but not read, change or invent them.
 */

export type Bind = string | number | null | ArrayBuffer
export interface Sql {
  all(query: string, ...binds: Bind[]): Record<string, unknown>[]
  /** Run several statements as one. */
  tx<T>(fn: () => T): T
}

export interface Req {
  method: string
  /** Path inside the clinic, e.g. "/push". */
  path: string
  query: URLSearchParams
  headers: (name: string) => string | null
  body: Uint8Array
}
export interface Res {
  status: number
  json?: unknown
  bytes?: Uint8Array
}

const MAX_BODY = 1_500_000
const MAX_SKEW = 5 * 60_000
/** A request to join waits this long for an admin; only a few can wait at once, so nobody can flood the screen. */
const JOIN_MS = 10 * 60_000
const MAX_JOINS = 5
const MAX_JOINS_HOUR = 30
const ADMIN = ['/device', '/limit', '/block', '/asks', '/claim', '/reveal', '/reply', '/deny', '/reset']
/** Cloudflare's free plan: 5 GB in all, 1 GB per object. Files are spread over SHARDS objects; a little is kept free. */
export const SHARDS = 5
const SHARD_LIMIT = 880_000_000
const MSG_LIMIT = 500_000_000
const PLAN = { bytes: 5_000_000_000, requests: 100_000, rows: 100_000 }

/** Where the parts of files are kept (other objects, so that one clinic can use the whole 5 GB). */
export interface Store {
  put(shard: number, key: string, body: Uint8Array): Promise<void>
  get(shard: number, key: string): Promise<Uint8Array | null>
  del(shard: number, keys: string[]): Promise<void>
}

const fail = (status: number, error: string): Res => ({ status, json: { error } })
const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)))
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer

export async function verify(pubHex: string, sigHex: string, text: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(pubHex) || !/^[0-9a-f]{128}$/.test(sigHex)) return false
  try {
    const key = await crypto.subtle.importKey('raw', unhex(pubHex), { name: 'Ed25519' }, false, ['verify'])
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, unhex(sigHex), new TextEncoder().encode(text))
  } catch {
    return false
  }
}
export const sha256 = async (b: Uint8Array): Promise<string> => hex(await crypto.subtle.digest('SHA-256', buf(b)))

export class Relay {
  constructor(
    private sql: Sql,
    /** Told after every change that other laptops should fetch. */
    private notify: (exceptDevice: string, what?: 'new' | 'join' | 'who') => void,
    private store: Store,
    /** Rows written since the last call (Cloudflare counts them). */
    private rowsWritten: () => number,
    private now: () => number = Date.now,
    /** Laptops with an open line right now. */
    private connected: () => Set<string> = () => new Set()
  ) {}

  private made = false
  /** Nothing is written until someone with the setup key creates the clinic: unknown ids cost nothing. */
  private exists(): boolean {
    if (this.made) return true
    try {
      this.sql.all('SELECT 1 FROM devices LIMIT 1')
      this.make()
      return true
    } catch {
      return false
    }
  }

  private make(): void {
    const sql = this.sql
    this.made = true
    sql.all(`CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, pub TEXT NOT NULL, blocked INTEGER NOT NULL DEFAULT 0, ack INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL)`)
    // Added later: the laptop's number (never given twice), whether only staff use it, and its own encrypted note (who is logged in).
    for (const c of ['no INTEGER', 'limited INTEGER NOT NULL DEFAULT 0', 'note TEXT']) {
      try {
        sql.all(`ALTER TABLE devices ADD COLUMN ${c}`)
      } catch {
        /* already there */
      }
    }
    sql.all(`CREATE TABLE IF NOT EXISTS msgs(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, dev TEXT NOT NULL, at INTEGER NOT NULL, size INTEGER NOT NULL, body BLOB NOT NULL)`)
    sql.all(`CREATE TABLE IF NOT EXISTS blobs(name TEXT NOT NULL, part INTEGER NOT NULL, shard INTEGER NOT NULL, key TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(name, part))`)
    sql.all(`CREATE TABLE IF NOT EXISTS blob_info(name TEXT PRIMARY KEY, parts INTEGER NOT NULL, dev TEXT NOT NULL, at INTEGER NOT NULL)`)
    sql.all(`CREATE TABLE IF NOT EXISTS blob_for(name TEXT NOT NULL, dev TEXT NOT NULL, PRIMARY KEY(name, dev))`)
    sql.all(`CREATE TABLE IF NOT EXISTS asks(id TEXT PRIMARY KEY, commitment TEXT NOT NULL, at INTEGER NOT NULL, dev TEXT, claim TEXT, reveal TEXT, reply TEXT, denied INTEGER NOT NULL DEFAULT 0)`)
    sql.all(`CREATE TABLE IF NOT EXISTS trash(shard INTEGER NOT NULL, key TEXT NOT NULL)`)
    sql.all(`CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)`)
  }

  private one(q: string, ...b: Bind[]): Record<string, unknown> | undefined {
    return this.sql.all(q, ...b)[0]
  }

  /** The number of the newest message ever received (messages themselves are deleted once everyone has them). */
  private top(): number {
    return Number(this.one("SELECT v FROM meta WHERE k = 'top'")?.v ?? 0)
  }

  private used(): number {
    const a = this.one('SELECT COALESCE(SUM(size), 0) AS s FROM msgs')!.s as number
    const b = this.one('SELECT COALESCE(SUM(size), 0) AS s FROM blobs')!.s as number
    return a + b
  }

  /** Which laptop signed this request? Null when unsigned, unknown or wrong. */
  async who(r: Req, path = r.path): Promise<{ id: string; blocked: boolean; limited: boolean } | null> {
    const id = r.headers('x-device') ?? ''
    const time = Number(r.headers('x-time'))
    if (!Number.isFinite(time) || Math.abs(this.now() - time) > MAX_SKEW) return null
    const d = this.one('SELECT pub, blocked, limited FROM devices WHERE id = ?', id)
    if (!d) return null
    const text = [r.method, path, r.query.toString(), String(time), await sha256(r.body)].join('\n')
    if (!(await verify(d.pub as string, r.headers('x-sig') ?? '', text))) return null
    return { id, blocked: d.blocked === 1, limited: d.limited === 1 }
  }

  private counted = { day: '', requests: 0, rows: 0 }

  /** Today's use, for the bars in the app. Kept in memory and stored now and then: counting must not use the limit up. */
  private count(): void {
    const day = new Date(this.now()).toISOString().slice(0, 10)
    if (!this.counted.day) {
      const v = this.one("SELECT v FROM meta WHERE k = 'use'")?.v
      this.counted = v ? (JSON.parse(String(v)) as typeof this.counted) : { day, requests: 0, rows: 0 }
    }
    if (this.counted.day !== day) this.counted = { day, requests: 0, rows: 0 }
    this.counted.requests++
    this.counted.rows += this.rowsWritten()
    if (this.counted.requests % 25 === 0) this.sql.all("INSERT INTO meta(k, v) VALUES ('use', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", JSON.stringify(this.counted))
  }

  async handle(r: Req): Promise<Res> {
    if (r.method === 'GET' && r.path === '/time') return { status: 200, json: { now: this.now() } }
    if (!this.exists()) return r.method === 'POST' && r.path === '/create' ? this.create(r) : fail(404, 'no_clinic')
    this.count()
    const res = await this.answerTo(r)
    await this.emptyTrash()
    return res
  }

  private async emptyTrash(): Promise<void> {
    const rows = this.sql.all('SELECT rowid AS id, shard, key FROM trash LIMIT 500')
    for (let s = 0; s < SHARDS; s++) {
      const mine = rows.filter((x) => x.shard === s)
      if (!mine.length) continue
      try {
        await this.store.del(s, mine.map((x) => x.key as string))
      } catch {
        continue // tried again at the next request
      }
      for (const x of mine) this.sql.all('DELETE FROM trash WHERE rowid = ?', x.id as number)
    }
  }

  private async answerTo(r: Req): Promise<Res> {
    if (r.body.length > MAX_BODY) return fail(413, 'too_big')
    if (r.method === 'POST' && r.path === '/create') return fail(409, 'exists')
    if (r.path.startsWith('/join/')) return this.join(r)
    const me = await this.who(r)
    if (!me) return fail(401, 'unsigned')
    if (me.blocked) return fail(403, 'blocked')
    // A laptop only staff use can't manage laptops, whatever its app was changed into.
    if (me.limited && ADMIN.includes(r.path)) return fail(403, 'limited')
    // Once a minute is enough for "last seen", and saves the daily writes.
    this.sql.all('UPDATE devices SET seen = ? WHERE id = ? AND seen < ?', this.now(), me.id, this.now() - 60_000)
    switch (r.method + ' ' + r.path) {
      case 'POST /push': return this.push(r, me.id)
      case 'GET /pull': return this.pull(r, me.id)
      case 'GET /status': return this.status()
      case 'POST /device': return this.addDevice(r, me.id)
      case 'POST /limit': return this.limit(r)
      case 'POST /block': return this.block(r, me.id)
      case 'GET /asks': return this.asks()
      case 'POST /claim': return this.claim(r, me.id)
      case 'GET /reveal': return this.reveal(r, me.id)
      case 'POST /reply': return this.reply(r, me.id)
      case 'POST /deny': return this.deny(r)
      case 'PUT /blob': return this.putBlob(r, me.id)
      case 'GET /blob': return this.getBlob(r)
      case 'POST /gotblob': return this.gotBlob(r, me.id)
      case 'POST /reset': return this.reset(me.id)
    }
    return fail(404, 'not_found')
  }

  private json(r: Req): Record<string, unknown> {
    try {
      const v = JSON.parse(new TextDecoder().decode(r.body)) as unknown
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  /** The first laptop. Only works once per clinic id, and proves it owns the key it registers. */
  private async create(r: Req): Promise<Res> {
    const b = this.json(r)
    const pub = String(b.pub ?? ''), id = String(b.id ?? '')
    if (!/^[0-9a-f]{32}$/.test(id) || !(await verify(pub, String(b.sig ?? ''), 'create\n' + id))) return fail(400, 'bad_create')
    // Awaited above: check again so that two creates at once can't both win.
    if (this.exists()) return fail(409, 'exists')
    this.make()
    this.sql.all('INSERT INTO devices(id, pub, seen, added, no) VALUES (?,?,?,?,?)', id, pub, this.now(), this.now(), Number(b.no) || 0)
    return { status: 200, json: {} }
  }

  private push(r: Req, me: string): Res {
    const id = r.query.get('id') ?? ''
    if (!/^[0-9a-f]{32}$/.test(id) || r.body.length === 0) return fail(400, 'bad_push')
    const had = this.one('SELECT seq FROM msgs WHERE id = ?', id)
    if (had) return { status: 200, json: { seq: had.seq } } // sent again after a lost answer
    if ((this.one('SELECT COALESCE(SUM(size), 0) AS s FROM msgs')!.s as number) > MSG_LIMIT) return fail(507, 'full')
    this.sql.all('INSERT INTO msgs(id, dev, at, size, body) VALUES (?,?,?,?,?)', id, me, this.now(), r.body.length, buf(r.body))
    const seq = this.one('SELECT seq FROM msgs WHERE id = ?', id)!.seq as number
    this.sql.all("INSERT INTO meta(k, v) VALUES ('top', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", String(seq))
    this.notify(me)
    return { status: 200, json: { seq } }
  }

  /** Messages after `after`. Asking for them confirms everything up to `after`, which is then no longer needed. */
  private pull(r: Req, me: string): Res {
    const after = Number(r.query.get('after') ?? 0) || 0
    const top = this.top()
    if (after > top) return fail(409, 'ahead')
    this.sql.all('UPDATE devices SET ack = ? WHERE id = ? AND ack < ?', after, me, after)
    this.clean()
    const rows = this.sql.all('SELECT seq, dev, body, size FROM msgs WHERE seq > ? ORDER BY seq LIMIT 50', after)
    const out: { seq: number; dev: string; body: string }[] = []
    let size = 0
    for (const m of rows) {
      size += m.size as number
      if (out.length && size > 4_000_000) break
      out.push({ seq: m.seq as number, dev: m.dev as string, body: b64(new Uint8Array(m.body as ArrayBuffer)) })
    }
    return { status: 200, json: { msgs: out, top, more: out.length > 0 && out[out.length - 1].seq < top } }
  }

  private clean(): void {
    const min = this.one('SELECT MIN(ack) AS m FROM devices WHERE blocked = 0')!.m as number | null
    if (min !== null) this.sql.all('DELETE FROM msgs WHERE seq <= ?', min)
  }

  private status(): Res {
    const on = this.connected()
    const devices = this.sql.all('SELECT id, blocked, ack, seen, note FROM devices ORDER BY added, id').map((d) => ({ ...d, connected: d.blocked === 0 && on.has(d.id as string) }))
    const top = this.top()
    return { status: 200, json: { devices, top, used: this.used(), limit: PLAN.bytes, today: { requests: this.counted.requests, rows: this.counted.rows }, perDay: { requests: PLAN.requests, rows: PLAN.rows }, now: this.now() } }
  }

  private addDevice(r: Req, me: string): Res {
    const b = this.json(r)
    const id = String(b.id ?? ''), pub = String(b.pub ?? '')
    if (!/^[0-9a-f]{32}$/.test(id) || !/^[0-9a-f]{64}$/.test(pub)) return fail(400, 'bad_device')
    if (this.one('SELECT 1 AS x FROM devices WHERE id = ? OR pub = ?', id, pub)) return fail(409, 'exists')
    // Two admins can approve at the same moment: the number (and so the letter and the ids) must not be given twice.
    const no = Number(b.no)
    if (!Number.isInteger(no) || no < 0) return fail(400, 'bad_device')
    if (this.one('SELECT 1 AS x FROM devices WHERE no = ?', no)) return fail(409, 'no_taken')
    // It starts from a snapshot, so it only needs what comes after that point.
    this.sql.all('INSERT INTO devices(id, pub, ack, added, no, limited) VALUES (?,?,?,?,?,?)', id, pub, Number(b.from ?? 0) || 0, this.now(), no, b.limited ? 1 : 0)
    this.notify(me)
    return { status: 200, json: {} }
  }

  private limit(r: Req): Res {
    const b = this.json(r)
    this.sql.all('UPDATE devices SET limited = ? WHERE id = ?', b.limited ? 1 : 0, String(b.id ?? ''))
    return { status: 200, json: {} }
  }

  /** Through the open line: the laptop's own note, encrypted and signed by it. */
  note(id: string, text: string): void {
    if (text.length > 4000 || !this.exists()) return
    this.sql.all('UPDATE devices SET note = ?, seen = ? WHERE id = ?', text, this.now(), id)
    this.notify(id, 'who')
  }

  /** The line of a laptop closed. */
  left(id: string): void {
    if (!this.exists()) return
    this.sql.all('UPDATE devices SET seen = ? WHERE id = ?', this.now(), id)
    this.notify(id, 'who')
  }

  private block(r: Req, me: string): Res {
    const id = String(this.json(r).id ?? '')
    if (id === me) return fail(400, 'self')
    if (!this.one('SELECT 1 AS x FROM devices WHERE id = ?', id)) return fail(404, 'not_found')
    this.sql.tx(() => {
      this.sql.all('UPDATE devices SET blocked = 1 WHERE id = ?', id)
      this.sql.all('DELETE FROM blob_for WHERE dev = ?', id)
      this.sql.all('DELETE FROM asks WHERE dev = ?', id)
      this.dropFreeBlobs()
      this.clean()
    })
    this.notify(me)
    return { status: 200, json: {} }
  }

  // ---------- joining ----------
  // The new PC sends a commitment to its keys; an admin's PC answers with its random part; only then are the keys shown.
  // Both screens calculate the same number from all of it, so nobody in between (also not this service) can put in
  // other keys without the numbers being different.

  private open(id: string): Record<string, unknown> | undefined {
    return this.one('SELECT * FROM asks WHERE id = ? AND at >= ?', id, this.now() - JOIN_MS)
  }

  /** The new PC: no key here yet, so it is only known by the random id it chose. */
  private join(r: Req): Res {
    const b = this.json(r)
    const id = r.query.get('id') ?? ''
    if (!/^[0-9a-f]{32}$/.test(id)) return fail(400, 'bad_ask')
    if (r.method === 'POST' && r.path === '/join/ask') {
      const commitment = String(b.commitment ?? '')
      if (!/^[0-9a-f]{64}$/.test(commitment) || this.one('SELECT 1 AS x FROM asks WHERE id = ?', id)) return fail(400, 'bad_ask')
      this.sql.all('DELETE FROM asks WHERE at < ?', this.now() - 3_600_000)
      if ((this.one('SELECT count(*) AS c FROM asks')!.c as number) >= MAX_JOINS_HOUR) return fail(429, 'too_many_asks')
      if ((this.one('SELECT count(*) AS c FROM asks WHERE at >= ? AND reply IS NULL AND denied = 0', this.now() - JOIN_MS)!.c as number) >= MAX_JOINS) return fail(429, 'too_many_asks')
      this.sql.all('INSERT INTO asks(id, commitment, at) VALUES (?,?,?)', id, commitment, this.now())
      this.notify('', 'join')
      return { status: 200, json: { minutes: JOIN_MS / 60_000 } }
    }
    const a = this.open(id)
    if (!a) return fail(404, 'expired')
    if (a.denied) return fail(403, 'denied')
    if (r.method === 'GET' && r.path === '/join/state') return { status: 200, json: { claim: a.claim, reply: a.reply } }
    if (r.method === 'POST' && r.path === '/join/reveal') {
      const text = String(b.reveal ?? '')
      if (!a.claim || a.reveal || !text || text.length > 20_000) return fail(409, 'bad_ask')
      this.sql.all('UPDATE asks SET reveal = ? WHERE id = ?', text, id)
      this.notify('', 'join')
      return { status: 200, json: {} }
    }
    return fail(404, 'not_found')
  }

  private asks(): Res {
    return { status: 200, json: { rows: this.sql.all('SELECT id, at, dev FROM asks WHERE at >= ? AND reply IS NULL AND denied = 0 ORDER BY at', this.now() - JOIN_MS) } }
  }

  /** One admin PC takes the request: the number is calculated with its random part. */
  private claim(r: Req, me: string): Res {
    const b = this.json(r)
    const a = this.open(String(b.id ?? ''))
    if (!a || a.denied) return fail(404, 'expired')
    if (a.claim && a.dev !== me) return fail(409, 'taken')
    const claim = String(b.claim ?? '')
    if (!a.claim && claim && claim.length < 2000) this.sql.all('UPDATE asks SET dev = ?, claim = ? WHERE id = ?', me, claim, a.id as string)
    return { status: 200, json: { commitment: a.commitment } }
  }

  private reveal(r: Req, me: string): Res {
    const a = this.open(r.query.get('id') ?? '')
    if (!a || a.denied || a.dev !== me) return fail(404, 'expired')
    return { status: 200, json: { reveal: a.reveal } }
  }

  private reply(r: Req, me: string): Res {
    const b = this.json(r)
    const a = this.open(String(b.id ?? ''))
    if (!a || a.denied || a.dev !== me || !a.reveal) return fail(404, 'expired')
    this.sql.all('UPDATE asks SET reply = ? WHERE id = ?', String(b.reply ?? ''), a.id as string)
    return { status: 200, json: {} }
  }

  private deny(r: Req): Res {
    this.sql.all('UPDATE asks SET denied = 1 WHERE id = ? AND reply IS NULL', String(this.json(r).id ?? ''))
    this.notify('', 'join')
    return { status: 200, json: {} }
  }

  // ---------- files: photos and snapshots, encrypted, in parts ----------

  private async putBlob(r: Req, me: string): Promise<Res> {
    const name = r.query.get('name') ?? ''
    const part = Number(r.query.get('part')), parts = Number(r.query.get('parts'))
    if (!/^[0-9a-z.-]{8,80}$/.test(name) || !Number.isInteger(part) || !Number.isInteger(parts) || part < 0 || part >= parts || parts > 4000) return fail(400, 'bad_blob')
    const done = this.one('SELECT 1 AS x FROM blob_info WHERE name = ?', name)
    if (done) return { status: 200, json: { done: true } }
    // The object with the most room.
    const full = new Array<number>(SHARDS).fill(0)
    for (const x of this.sql.all('SELECT shard, SUM(size) AS s FROM blobs GROUP BY shard')) full[x.shard as number] = x.s as number
    const shard = full.indexOf(Math.min(...full))
    if (full[shard] + r.body.length > SHARD_LIMIT) return fail(507, 'full')
    const only = r.query.get('for')
    const key = hex(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer)
    await this.store.put(shard, key, r.body)
    this.sql.tx(() => {
      if (this.one('SELECT 1 AS x FROM blob_info WHERE name = ?', name)) {
        // Another laptop finished the same file meanwhile.
        this.sql.all('INSERT INTO trash(shard, key) VALUES (?,?)', shard, key)
        return
      }
      this.sql.all('INSERT INTO trash(shard, key) SELECT shard, key FROM blobs WHERE name = ? AND part = ?', name, part)
      this.sql.all('INSERT INTO blobs(name, part, shard, key, size, at) VALUES (?,?,?,?,?,?) ON CONFLICT(name, part) DO UPDATE SET shard = excluded.shard, key = excluded.key, size = excluded.size, at = excluded.at', name, part, shard, key, r.body.length, this.now())
      const have = this.one('SELECT count(*) AS c FROM blobs WHERE name = ?', name)!.c as number
      if (have < parts) return
      this.sql.all('INSERT INTO blob_info(name, parts, dev, at) VALUES (?,?,?,?)', name, parts, me, this.now())
      const to = only ? this.sql.all('SELECT id FROM devices WHERE id = ? AND blocked = 0', only) : this.sql.all('SELECT id FROM devices WHERE id <> ? AND blocked = 0', me)
      for (const d of to) this.sql.all('INSERT OR IGNORE INTO blob_for(name, dev) VALUES (?,?)', name, d.id as string)
      this.dropFreeBlobs()
    })
    return { status: 200, json: { done: this.one('SELECT count(*) AS c FROM blobs WHERE name = ?', name)!.c === 0 || !!this.one('SELECT 1 AS x FROM blob_info WHERE name = ?', name) } }
  }

  private async getBlob(r: Req): Promise<Res> {
    const name = r.query.get('name') ?? ''
    const info = this.one('SELECT parts FROM blob_info WHERE name = ?', name)
    if (!info) return fail(404, 'no_blob')
    const p = this.one('SELECT shard, key FROM blobs WHERE name = ? AND part = ?', name, Number(r.query.get('part') ?? 0))
    const body = p ? await this.store.get(p.shard as number, p.key as string) : null
    if (!body) return fail(404, 'no_part')
    const head = new Uint8Array(4)
    new DataView(head.buffer).setUint32(0, info.parts as number)
    const all = new Uint8Array(4 + body.length)
    all.set(head)
    all.set(body, 4)
    return { status: 200, bytes: all }
  }

  private gotBlob(r: Req, me: string): Res {
    this.sql.all('DELETE FROM blob_for WHERE name = ? AND dev = ?', String(this.json(r).name ?? ''), me)
    this.dropFreeBlobs()
    return { status: 200, json: {} }
  }

  /** Files nobody is waiting for any more. Uploads that never finished go after a day. */
  private dropFreeBlobs(): void {
    const free = 'name IN (SELECT name FROM blob_info WHERE name NOT IN (SELECT name FROM blob_for))'
    this.sql.all(`INSERT INTO trash(shard, key) SELECT shard, key FROM blobs WHERE ${free}`)
    this.sql.all(`DELETE FROM blobs WHERE ${free}`)
    this.sql.all('DELETE FROM blob_info WHERE name NOT IN (SELECT name FROM blob_for)')
    this.sql.all('INSERT INTO trash(shard, key) SELECT shard, key FROM blobs WHERE name NOT IN (SELECT name FROM blob_info) AND at < ?', this.now() - 86_400_000)
    this.sql.all('DELETE FROM blobs WHERE name NOT IN (SELECT name FROM blob_info) AND at < ?', this.now() - 86_400_000)
  }

  /** Restoring a backup for everyone: what was waiting belongs to the old data. */
  private reset(me: string): Res {
    this.sql.all('DELETE FROM msgs')
    this.notify(me)
    return { status: 200, json: {} }
  }
}

export function b64(u: Uint8Array): string {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
