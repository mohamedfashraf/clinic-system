/*
 * The functions the Swift app gives the engine (ios/app/Sources/ClinicManager/Engine*.swift).
 * Bytes always travel as Uint8Array. A native function that fails throws an Error with a Node-like `code`.
 * Functions that take a callback id answer later through __cm.done(id, error, value).
 */
export interface Native {
  log(level: string, text: string): void
  paths(): { userData: string; documents: string; tmp: string; home: string; app: string; exports: string }
  device(): { name: string; model: string; system: string; memory: number; uptime: number; cpus: number }
  setTimer(id: number, ms: number): void
  clearTimer(id: number): void
  emit(event: string, json: string): void
  /** The answer to __cm.invokeCb(channel, payload, id). */
  reply(id: number, json: string): void

  // files
  exists(p: string): boolean
  read(p: string): Uint8Array
  write(p: string, data: Uint8Array, append: boolean): void
  mkdir(p: string, recursive: boolean): void
  readdir(p: string): string[]
  stat(p: string): { size: number; mtimeMs: number; birthtimeMs: number; dir: boolean; file: boolean }
  unlink(p: string): void
  rename(from: string, to: string): void
  copy(from: string, to: string): void
  rm(p: string, recursive: boolean, force: boolean): void
  open(p: string, flags: string): number
  readFd(fd: number, length: number, position: number): Uint8Array
  writeFd(fd: number, data: Uint8Array, position: number): number
  closeFd(fd: number): void
  fsyncFd(fd: number): void

  // crypto
  randomBytes(n: number): Uint8Array
  sha256(data: Uint8Array): Uint8Array
  gcmSeal(key: Uint8Array, iv: Uint8Array, plain: Uint8Array, aad: Uint8Array | null): Uint8Array
  gcmOpen(key: Uint8Array, iv: Uint8Array, data: Uint8Array, tag: Uint8Array, aad: Uint8Array | null): Uint8Array
  scrypt(pw: Uint8Array, salt: Uint8Array, N: number, r: number, p: number, len: number, cb: number): void
  hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, len: number): Uint8Array
  edPublic(priv: Uint8Array): Uint8Array
  edSign(priv: Uint8Array, data: Uint8Array): Uint8Array
  edVerify(pub: Uint8Array, data: Uint8Array, sig: Uint8Array): boolean
  xPublic(priv: Uint8Array): Uint8Array
  xShared(priv: Uint8Array, pub: Uint8Array): Uint8Array
  rsaOaepSha256(spkiDer: Uint8Array, data: Uint8Array): Uint8Array
  gzip(data: Uint8Array): Uint8Array
  gunzip(data: Uint8Array, max: number): Uint8Array

  // sqlite (handles are numbers)
  dbOpen(file: string, readonly: boolean, mustExist: boolean): number
  dbClose(db: number): void
  dbExec(db: number, sql: string): void
  dbPrepare(db: number, sql: string): { id: number; reader: boolean }
  dbRun(stmt: number, params: unknown[] | Record<string, unknown>): { changes: number; lastInsertRowid: number }
  /** mode: 0 all, 1 first row; shape: 0 objects, 1 arrays (raw), 2 first column (pluck). Answer: 'J'|'B' + JSON. */
  dbQuery(stmt: number, params: unknown[] | Record<string, unknown>, mode: number, shape: number): string
  dbFunction(db: number, name: string, fn: (...args: unknown[]) => unknown, nargs: number, deterministic: boolean): void
  dbAutocommit(db: number): boolean

  // network
  fetch(id: number, method: string, url: string, headers: Record<string, string>, body: Uint8Array | null, timeoutMs: number): void
  wsOpen(id: number, url: string): void
  wsSend(id: number, text: string): void
  wsClose(id: number): void

  // screens of the phone
  pickFiles(json: string, cb: number): void
  shareFile(path: string): void
  previewFile(path: string, cb: number): void
  openURL(url: string, cb: number): void
  clipboardText(): string
  htmlToPdf(html: string, pageSize: string, cb: number): void
  printHtml(html: string, pageSize: string, cb: number): void
  reload(): void

  // Face ID / Touch ID / passcode: a text in the Keychain that iOS gives back only after the person's yes.
  // Errors: BIO_CANCEL (closed), BIO_LOST (no longer there), BIO_FAIL.
  /** 'face' | 'touch' | 'code' (only a passcode) | '' (no passcode) */
  bioKind(): string
  bioSave(name: string, secret: string, reason: string, cb: number): void
  bioLoad(name: string, reason: string, cb: number): void
  bioDelete(name: string): void
}

declare global {
  // eslint-disable-next-line no-var
  var __native: Native
}

export const N = (): Native => globalThis.__native

// ---------- callbacks from Swift ----------

type Waiting = { resolve: (v: unknown) => void; reject: (e: unknown) => void }
const waiting = new Map<number, Waiting>()
let nextId = 1

/** Start a native call that answers later. */
export function later<T>(start: (id: number) => void): Promise<T> {
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject })
    try {
      start(id)
    } catch (e) {
      waiting.delete(id)
      reject(e)
    }
  })
}

export function done(id: number, error: string | null, value: unknown): void {
  const w = waiting.get(id)
  if (!w) return
  waiting.delete(id)
  if (error) {
    const [code, ...msg] = error.split('|')
    const e = new Error(msg.join('|') || code) as Error & { code?: string }
    e.code = code
    w.reject(e)
  } else w.resolve(value)
}
