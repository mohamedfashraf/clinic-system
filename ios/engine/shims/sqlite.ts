/*
 * The part of better-sqlite3(-multiple-ciphers) the engine uses, on the same SQLite3 Multiple Ciphers C code compiled into
 * the iPhone app (ios/app/Sources/CNative). Same file format and encryption as on Windows.
 */
import { Buffer } from 'buffer'
import { N } from '../native'

export class SqliteError extends Error {
  constructor(message: string, public code: string) {
    super(message)
    this.name = 'SqliteError'
  }
}

type Params = unknown[] | Record<string, unknown>

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer) && !(v instanceof Date)

function value(v: unknown): unknown {
  if (v === undefined || v === null) return null
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'bigint') return Number(v)
  if (v instanceof ArrayBuffer) return new Uint8Array(v)
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
  if (typeof v === 'number' || typeof v === 'string') return v
  throw new TypeError('SQLite3 can only bind numbers, strings, bigints, buffers, and null')
}

function params(args: unknown[]): Params {
  const pos: unknown[] = []
  let named: Record<string, unknown> | null = null
  for (const a of args) {
    if (Array.isArray(a)) pos.push(...a.map(value))
    else if (isPlainObject(a)) {
      named = {}
      for (const k of Object.keys(a)) named[k] = value(a[k])
    } else pos.push(value(a))
  }
  if (named && pos.length) throw new TypeError('Mixing named and anonymous parameters is not supported on iOS')
  return named ?? pos
}

const BLOB = '\u0000b64:'
function blobs(v: unknown): unknown {
  if (typeof v === 'string') return v.startsWith(BLOB) ? Buffer.from(v.slice(BLOB.length), 'base64') : v
  if (Array.isArray(v)) return v.map(blobs)
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    for (const k of Object.keys(o)) o[k] = blobs(o[k])
  }
  return v
}
/** Rows come back as JSON (fast to read); blobs are marked and turned into Buffers. */
const parse = (s: string): unknown => (s[0] === 'B' ? blobs(JSON.parse(s.slice(1))) : JSON.parse(s.slice(1)))

function wrapErr<T>(fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    const err = e as Error & { code?: string }
    if (err && err.code && err.code.startsWith('SQLITE')) throw new SqliteError(err.message, err.code)
    throw e
  }
}

export class Statement {
  readonly reader: boolean
  private id: number
  private shape = 0
  private bound: Params | null = null
  constructor(
    readonly database: Database,
    readonly source: string
  ) {
    const s = wrapErr(() => N().dbPrepare(database.handle(), source))
    this.id = s.id
    this.reader = s.reader
  }
  private args(a: unknown[]): Params {
    if (this.bound) {
      if (a.length) throw new TypeError('This statement already has bound parameters')
      return this.bound
    }
    return params(a)
  }
  bind(...a: unknown[]): this {
    this.bound = params(a)
    return this
  }
  pluck(on = true): this {
    this.shape = on ? 2 : this.shape === 2 ? 0 : this.shape
    return this
  }
  raw(on = true): this {
    this.shape = on ? 1 : this.shape === 1 ? 0 : this.shape
    return this
  }
  expand(): this {
    throw new Error('expand() is not supported on iOS')
  }
  run(...a: unknown[]): { changes: number; lastInsertRowid: number } {
    return wrapErr(() => N().dbRun(this.id, this.args(a)))
  }
  get(...a: unknown[]): unknown {
    const r = parse(wrapErr(() => N().dbQuery(this.id, this.args(a), 1, this.shape)))
    return r === null ? undefined : r
  }
  all(...a: unknown[]): unknown[] {
    return parse(wrapErr(() => N().dbQuery(this.id, this.args(a), 0, this.shape))) as unknown[]
  }
  *iterate(...a: unknown[]): IterableIterator<unknown> {
    yield* this.all(...a)
  }
}

type Tx<F extends (...a: never[]) => unknown> = F & { deferred: F; immediate: F; exclusive: F; default: F }

export default class Database {
  private h: number | null
  readonly name: string
  readonly memory: boolean
  readonly readonly: boolean
  constructor(file: string = ':memory:', opts: { readonly?: boolean; fileMustExist?: boolean } = {}) {
    this.name = file
    this.memory = file === ':memory:' || file === ''
    this.readonly = !!opts.readonly
    this.h = wrapErr(() => N().dbOpen(file, !!opts.readonly, !!opts.fileMustExist))
  }
  handle(): number {
    if (this.h === null) throw new TypeError('The database connection is not open')
    return this.h
  }
  get open(): boolean {
    return this.h !== null
  }
  get inTransaction(): boolean {
    return this.h !== null && !N().dbAutocommit(this.h)
  }
  prepare(sql: string): Statement {
    return new Statement(this, sql)
  }
  exec(sql: string): this {
    wrapErr(() => N().dbExec(this.handle(), sql))
    return this
  }
  pragma(source: string, opts: { simple?: boolean } = {}): unknown {
    const st = this.prepare(`PRAGMA ${source}`)
    if (!opts.simple) return st.reader ? st.all() : (st.run(), [])
    if (!st.reader) {
      st.run()
      return undefined
    }
    return st.pluck().get()
  }
  function(name: string, a: { deterministic?: boolean; varargs?: boolean; directOnly?: boolean } | ((...x: unknown[]) => unknown), b?: (...x: unknown[]) => unknown): this {
    const opts = typeof a === 'function' ? {} : a
    const fn = (typeof a === 'function' ? a : b)!
    const call = (...args: unknown[]): unknown => {
      const r = fn(...args)
      return typeof r === 'boolean' ? (r ? 1 : 0) : r === undefined ? null : r
    }
    wrapErr(() => N().dbFunction(this.handle(), name, call, opts.varargs ? -1 : fn.length, !!opts.deterministic))
    return this
  }
  transaction<F extends (...a: never[]) => unknown>(fn: F): Tx<F> {
    const run = (begin: string): F =>
      function (this: unknown, ...args: never[]) {
        if (db.inTransaction) {
          db.exec('SAVEPOINT "_bs3."')
          try {
            const r = fn.apply(this, args)
            db.exec('RELEASE "_bs3."')
            return r
          } catch (e) {
            if (db.inTransaction) {
              db.exec('ROLLBACK TO "_bs3."')
              db.exec('RELEASE "_bs3."')
            }
            throw e
          }
        }
        db.exec(begin)
        try {
          const r = fn.apply(this, args)
          db.exec('COMMIT')
          return r
        } catch (e) {
          if (db.inTransaction) db.exec('ROLLBACK')
          throw e
        }
      } as F
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this
    const t = run('BEGIN') as Tx<F>
    t.deferred = t
    t.default = t
    t.immediate = run('BEGIN IMMEDIATE')
    t.exclusive = run('BEGIN EXCLUSIVE')
    return t
  }
  close(): this {
    if (this.h !== null) N().dbClose(this.h)
    this.h = null
    return this
  }
  static SqliteError = SqliteError
}
