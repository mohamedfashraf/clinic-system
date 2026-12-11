/*
 * What Node and a browser give for free and iOS's bare JavaScript engine (JavaScriptCore) lacks:
 * timers, Buffer, process, URL, TextEncoder, AbortSignal, fetch, WebSocket, console.
 * This file runs before anything else in the engine.
 */
import 'core-js/actual/url'
import 'core-js/actual/url-search-params'
import { Buffer } from 'buffer'
import { done, later, N } from './native'

const g = globalThis as Record<string, unknown>
g.global = globalThis
g.Buffer = Buffer

// The `buffer` package predates Node's 'base64url' encoding (used by invitations and developer recovery).
{
  type Enc = BufferEncoding | 'base64url'
  const proto = Buffer.prototype as unknown as { toString: (e?: string, s?: number, x?: number) => string }
  const toString = proto.toString
  proto.toString = function (this: Buffer, enc?: string, s?: number, x?: number): string {
    if (enc === 'base64url') return toString.call(this, 'base64', s, x).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    return toString.call(this, enc, s, x)
  }
  const fromUrl = (s: string): string => s.replace(/-/g, '+').replace(/_/g, '/')
  const B = Buffer as unknown as Record<string, (...a: unknown[]) => unknown>
  const from = B.from
  B.from = function (v: unknown, enc?: unknown, len?: unknown) {
    if (typeof v === 'string' && enc === 'base64url') return from.call(Buffer, fromUrl(v), 'base64')
    return from.call(Buffer, v, enc, len)
  }
  const byteLength = B.byteLength
  B.byteLength = (v: unknown, enc?: unknown) => (typeof v === 'string' && enc === 'base64url' ? byteLength(fromUrl(v), 'base64') : byteLength(v, enc))
  const isEncoding = B.isEncoding
  B.isEncoding = (e: unknown) => (e as Enc) === 'base64url' || (isEncoding(e) as boolean)
}

// ---------- console ----------

const show = (v: unknown): string => {
  if (typeof v === 'string') return v
  if (v instanceof Error) return `${v.name}: ${v.message}${v.stack ? '\n' + v.stack : ''}`
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}
const logger = (level: string) => (...a: unknown[]): void => N().log(level, a.map(show).join(' '))
g.console = { log: logger('log'), info: logger('info'), warn: logger('warn'), error: logger('error'), debug: logger('debug') }

// ---------- timers ----------

class Timeout {
  constructor(public id: number) {}
  unref(): this {
    return this
  }
  ref(): this {
    return this
  }
  hasRef(): boolean {
    return true
  }
  [Symbol.toPrimitive](): number {
    return this.id
  }
}
const timers = new Map<number, { fn: () => void; every: number | null }>()
let timerId = 1
function addTimer(fn: (...a: unknown[]) => void, ms: unknown, every: boolean, args: unknown[]): Timeout {
  const id = timerId++
  const wait = Math.max(0, Number(ms) || 0)
  timers.set(id, { fn: () => fn(...args), every: every ? Math.max(1, wait) : null })
  N().setTimer(id, wait)
  return new Timeout(id)
}
const idOf = (t: unknown): number => (t instanceof Timeout ? t.id : Number(t))
function clearTimer(t: unknown): void {
  if (t === undefined || t === null) return
  const id = idOf(t)
  if (timers.delete(id)) N().clearTimer(id)
}
/** Swift calls this when a timer is due. */
function fire(id: number): void {
  const t = timers.get(id)
  if (!t) return
  if (t.every === null) timers.delete(id)
  else N().setTimer(id, t.every)
  try {
    t.fn()
  } catch (e) {
    console.error('timer', e)
  }
}
g.setTimeout = (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => addTimer(fn, ms, false, args)
g.setInterval = (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => addTimer(fn, ms, true, args)
g.setImmediate = (fn: (...a: unknown[]) => void, ...args: unknown[]) => addTimer(fn, 0, false, args)
g.clearTimeout = clearTimer
g.clearInterval = clearTimer
g.clearImmediate = clearTimer
if (typeof g.queueMicrotask !== 'function') g.queueMicrotask = (fn: () => void) => void Promise.resolve().then(fn)

// ---------- process ----------

g.process = {
  env: {} as Record<string, string | undefined>,
  platform: 'ios',
  arch: 'arm64',
  versions: { node: '', electron: '', chrome: '', ios: '' },
  argv: [],
  cwd: () => '/',
  nextTick: (fn: (...a: unknown[]) => void, ...args: unknown[]) => queueMicrotask(() => fn(...args)),
  memoryUsage: () => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }),
  on: () => undefined,
  once: () => undefined,
  exit: () => N().reload(),
  hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(Math.round(Date.now() * 1e6)) })
}

// ---------- text, base64, performance ----------

class TextEncoderLite {
  readonly encoding = 'utf-8'
  encode(s = ''): Uint8Array {
    const b = Buffer.from(String(s), 'utf8')
    return new Uint8Array(b.buffer, b.byteOffset, b.length)
  }
}
class TextDecoderLite {
  readonly encoding = 'utf-8'
  decode(b?: ArrayBuffer | ArrayBufferView): string {
    if (!b) return ''
    const u = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
    return Buffer.from(u.buffer, u.byteOffset, u.byteLength).toString('utf8')
  }
}
if (typeof g.TextEncoder !== 'function') g.TextEncoder = TextEncoderLite
if (typeof g.TextDecoder !== 'function') g.TextDecoder = TextDecoderLite
if (typeof g.atob !== 'function') g.atob = (s: string) => Buffer.from(s, 'base64').toString('latin1')
if (typeof g.btoa !== 'function') g.btoa = (s: string) => Buffer.from(s, 'latin1').toString('base64')
if (typeof g.performance !== 'object') {
  const t0 = Date.now()
  g.performance = { now: () => Date.now() - t0 }
}
if (typeof g.crypto !== 'object') {
  g.crypto = {
    getRandomValues<T extends ArrayBufferView>(a: T): T {
      const r = N().randomBytes(a.byteLength)
      new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(r)
      return a
    },
    randomUUID: () => {
      const b = N().randomBytes(16)
      b[6] = (b[6] & 0x0f) | 0x40
      b[8] = (b[8] & 0x3f) | 0x80
      const h = Buffer.from(b).toString('hex')
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    }
  }
}

// ---------- events (enough for AbortSignal and WebSocket) ----------

type Listener = (e: { type: string; data?: unknown }) => void
class Events {
  private ls = new Map<string, Set<Listener>>()
  addEventListener(type: string, fn: Listener): void {
    if (!this.ls.has(type)) this.ls.set(type, new Set())
    this.ls.get(type)!.add(fn)
  }
  removeEventListener(type: string, fn: Listener): void {
    this.ls.get(type)?.delete(fn)
  }
  protected dispatch(type: string, e: { type: string; data?: unknown } = { type }): void {
    const on = (this as unknown as Record<string, unknown>)['on' + type]
    try {
      if (typeof on === 'function') on.call(this, e)
      for (const fn of [...(this.ls.get(type) ?? [])]) fn.call(this, e)
    } catch (err) {
      console.error('event', type, err)
    }
  }
}

class AbortSignalLite extends Events {
  aborted = false
  reason: unknown = undefined
  onabort: Listener | null = null
  _abort(reason: unknown): void {
    if (this.aborted) return
    this.aborted = true
    this.reason = reason
    this.dispatch('abort')
  }
  throwIfAborted(): void {
    if (this.aborted) throw this.reason
  }
  static timeout(ms: number): AbortSignalLite {
    const s = new AbortSignalLite()
    setTimeout(() => {
      const e = new Error('The operation timed out.')
      e.name = 'TimeoutError'
      s._abort(e)
    }, ms)
    return s
  }
  static abort(reason?: unknown): AbortSignalLite {
    const s = new AbortSignalLite()
    s._abort(reason ?? new Error('aborted'))
    return s
  }
}
class AbortControllerLite {
  signal = new AbortSignalLite()
  abort(reason?: unknown): void {
    const e = reason ?? Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })
    this.signal._abort(e)
  }
}
g.AbortSignal = AbortSignalLite
g.AbortController = AbortControllerLite

// ---------- fetch ----------

class HeadersLite {
  private h = new Map<string, string>()
  constructor(init?: Record<string, string> | [string, string][]) {
    if (Array.isArray(init)) for (const [k, v] of init) this.h.set(k.toLowerCase(), String(v))
    else if (init) for (const k of Object.keys(init)) this.h.set(k.toLowerCase(), String(init[k]))
  }
  get(k: string): string | null {
    return this.h.get(k.toLowerCase()) ?? null
  }
  has(k: string): boolean {
    return this.h.has(k.toLowerCase())
  }
  set(k: string, v: string): void {
    this.h.set(k.toLowerCase(), String(v))
  }
  forEach(fn: (v: string, k: string) => void): void {
    this.h.forEach(fn)
  }
  toObject(): Record<string, string> {
    return Object.fromEntries(this.h)
  }
}

class ResponseLite {
  readonly ok: boolean
  readonly headers: HeadersLite
  constructor(
    readonly status: number,
    headers: Record<string, string>,
    private body: Uint8Array,
    readonly url: string
  ) {
    this.ok = status >= 200 && status < 300
    this.headers = new HeadersLite(headers)
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.body.buffer.slice(this.body.byteOffset, this.body.byteOffset + this.body.byteLength) as ArrayBuffer
  }
  async text(): Promise<string> {
    return Buffer.from(this.body.buffer, this.body.byteOffset, this.body.byteLength).toString('utf8')
  }
  async json(): Promise<unknown> {
    return JSON.parse(await this.text())
  }
}

function bodyBytes(b: unknown): Uint8Array | null {
  if (b === undefined || b === null) return null
  if (typeof b === 'string') return new Uint8Array(Buffer.from(b, 'utf8'))
  if (b instanceof ArrayBuffer) return new Uint8Array(b)
  if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
  throw new TypeError('Unsupported body')
}

g.Headers = HeadersLite
g.Response = ResponseLite
g.fetch = (input: string | { url: string }, init: { method?: string; headers?: Record<string, string> | HeadersLite; body?: unknown; signal?: AbortSignalLite } = {}) => {
  const url = typeof input === 'string' ? input : String(input.url ?? input)
  const headers = init.headers instanceof HeadersLite ? init.headers.toObject() : { ...(init.headers ?? {}) }
  for (const k of Object.keys(headers)) headers[k] = String(headers[k])
  const body = bodyBytes(init.body)
  const signal = init.signal
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(signal!.reason)
    signal?.addEventListener('abort', onAbort)
    later<{ status: number; headers: Record<string, string>; body: Uint8Array }>((id) =>
      N().fetch(id, (init.method ?? 'GET').toUpperCase(), url, headers, body, 120_000)
    ).then(
      (r) => {
        signal?.removeEventListener('abort', onAbort)
        resolve(new ResponseLite(r.status, r.headers, r.body, url))
      },
      (e) => {
        signal?.removeEventListener('abort', onAbort)
        reject(Object.assign(new TypeError('fetch failed'), { cause: e }))
      }
    )
  })
}

// ---------- WebSocket ----------

const sockets = new Map<number, WebSocketLite>()
let socketId = 1
class WebSocketLite extends Events {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  readyState = 0
  onopen: Listener | null = null
  onmessage: Listener | null = null
  onclose: Listener | null = null
  onerror: Listener | null = null
  private id = socketId++
  constructor(readonly url: string) {
    super()
    sockets.set(this.id, this)
    N().wsOpen(this.id, url)
  }
  send(text: string): void {
    if (this.readyState !== 1) throw new Error('WebSocket is not open')
    N().wsSend(this.id, String(text))
  }
  close(): void {
    if (this.readyState >= 2) return
    this.readyState = 2
    N().wsClose(this.id)
  }
  /** Swift tells what happened: open, message (text), close, error. */
  _event(type: string, data?: string): void {
    if (type === 'open') this.readyState = 1
    if (type === 'close') {
      if (this.readyState === 3) return
      this.readyState = 3
      sockets.delete(this.id)
    }
    this.dispatch(type, { type, data })
  }
}
g.WebSocket = WebSocketLite

// ---------- the doors Swift knocks on ----------

g.__cmHost = {
  fire,
  done,
  ws: (id: number, type: string, data?: string) => sockets.get(id)?._event(type, data),
  later
}
