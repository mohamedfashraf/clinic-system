/*
 * Node's `crypto` (the parts the engine uses) on Apple's CryptoKit. Same algorithms and formats as on Windows, so keys,
 * backups and sync messages made on one open on the other: AES-256-GCM, scrypt, HKDF-SHA256, Ed25519, X25519, SHA-256,
 * RSA-OAEP-SHA256 (developer recovery).
 */
import { Buffer } from 'buffer'
import { later, N } from '../native'
import { buf, u8 } from './fs'

type Bytes = Uint8Array | ArrayBuffer | string
const bytes = (b: Bytes, enc?: BufferEncoding): Uint8Array => u8(b, enc ?? 'utf8')

export const randomBytes = (n: number): Buffer => buf(N().randomBytes(n))
export function randomUUID(): string {
  return (globalThis.crypto as { randomUUID: () => string }).randomUUID()
}
export function randomInt(min: number, max?: number): number {
  if (max === undefined) [min, max] = [0, min]
  const range = max - min
  const r = N().randomBytes(6)
  const v = r.reduce((a, x) => a * 256 + x, 0)
  return min + (v % range)
}
export function getRandomValues<T extends ArrayBufferView>(a: T): T {
  return (globalThis.crypto as { getRandomValues: <X extends ArrayBufferView>(a: X) => X }).getRandomValues(a)
}

// ---------- hashes ----------

class Hash {
  private parts: Uint8Array[] = []
  constructor(alg: string) {
    if (alg.toLowerCase() !== 'sha256') throw new Error(`Digest method not supported: ${alg}`)
  }
  update(d: Bytes, enc?: BufferEncoding): this {
    this.parts.push(bytes(d, enc))
    return this
  }
  digest(): Buffer
  digest(enc: BufferEncoding): string
  digest(enc?: BufferEncoding): Buffer | string {
    const out = buf(N().sha256(Buffer.concat(this.parts)))
    return enc ? out.toString(enc) : out
  }
}
export const createHash = (alg: string): Hash => new Hash(alg)

// ---------- AES-256-GCM (whole message at once: update() collects, final() does the work) ----------

const checkGcm = (alg: string, key: Bytes, iv: Bytes): void => {
  if (alg.toLowerCase() !== 'aes-256-gcm') throw new Error(`Cipher not supported: ${alg}`)
  if (bytes(key).byteLength !== 32) throw new Error('Invalid key length')
  if (bytes(iv).byteLength !== 12) throw new Error('Invalid IV length (12 bytes expected)')
}

class Cipher {
  private parts: Uint8Array[] = []
  private aad: Uint8Array | null = null
  private tag: Buffer | null = null
  constructor(alg: string, private key: Bytes, private iv: Bytes) {
    checkGcm(alg, key, iv)
  }
  setAAD(a: Bytes): this {
    this.aad = bytes(a)
    return this
  }
  update(d: Bytes, enc?: BufferEncoding): Buffer {
    this.parts.push(bytes(d, enc))
    return Buffer.alloc(0)
  }
  final(): Buffer {
    const out = N().gcmSeal(bytes(this.key), bytes(this.iv), Buffer.concat(this.parts), this.aad)
    const n = out.byteLength - 16
    this.tag = buf(out.subarray(n))
    return buf(out.subarray(0, n))
  }
  getAuthTag(): Buffer {
    if (!this.tag) throw new Error('Call final() first')
    return this.tag
  }
}

class Decipher {
  private parts: Uint8Array[] = []
  private aad: Uint8Array | null = null
  private tag: Uint8Array | null = null
  constructor(alg: string, private key: Bytes, private iv: Bytes) {
    checkGcm(alg, key, iv)
  }
  setAAD(a: Bytes): this {
    this.aad = bytes(a)
    return this
  }
  setAuthTag(t: Bytes): this {
    this.tag = bytes(t)
    return this
  }
  update(d: Bytes, enc?: BufferEncoding): Buffer {
    this.parts.push(bytes(d, enc))
    return Buffer.alloc(0)
  }
  final(): Buffer {
    if (!this.tag || this.tag.byteLength !== 16) throw new Error('Unsupported state or unable to authenticate data')
    return buf(N().gcmOpen(bytes(this.key), bytes(this.iv), Buffer.concat(this.parts), this.tag, this.aad))
  }
}

export const createCipheriv = (alg: string, key: Bytes, iv: Bytes): Cipher => new Cipher(alg, key, iv)
export const createDecipheriv = (alg: string, key: Bytes, iv: Bytes): Decipher => new Decipher(alg, key, iv)

// ---------- scrypt / HKDF ----------

type ScryptOpts = { N?: number; r?: number; p?: number; cost?: number; blockSize?: number; parallelization?: number; maxmem?: number }
export function scrypt(pw: Bytes, salt: Bytes, len: number, a: ScryptOpts | ((e: Error | null, k: Buffer) => void), b?: (e: Error | null, k: Buffer) => void): void {
  const opts = (typeof a === 'function' ? {} : a) ?? {}
  const cb = (typeof a === 'function' ? a : b)!
  const n = opts.N ?? opts.cost ?? 16384
  const r = opts.r ?? opts.blockSize ?? 8
  const p = opts.p ?? opts.parallelization ?? 1
  later<Uint8Array>((id) => N().scrypt(bytes(pw), bytes(salt), n, r, p, len, id)).then(
    (k) => cb(null, buf(k)),
    (e) => cb(e as Error, Buffer.alloc(0))
  )
}

export function hkdfSync(digest: string, ikm: Bytes | KeyObject, salt: Bytes, info: Bytes, len: number): ArrayBuffer {
  if (digest.toLowerCase() !== 'sha256') throw new Error(`HKDF digest not supported: ${digest}`)
  const key = ikm instanceof KeyObject ? ikm.raw : bytes(ikm)
  const out = N().hkdf(key, bytes(salt), bytes(info), len)
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer
}

// ---------- Ed25519 / X25519 keys ----------

const DER = {
  edPub: '302a300506032b6570032100',
  edPriv: '302e020100300506032b657004220420',
  xPub: '302a300506032b656e032100',
  xPriv: '302e020100300506032b656e04220420'
}
type Kind = 'ed25519' | 'x25519'

export class KeyObject {
  constructor(
    readonly type: 'public' | 'private',
    readonly kind: Kind,
    readonly raw: Uint8Array
  ) {}
  get asymmetricKeyType(): Kind {
    return this.kind
  }
  export(o: { type?: string; format?: string } = {}): Buffer {
    if (o.format && o.format !== 'der') throw new Error('Only DER export is supported here')
    const prefix = this.kind === 'ed25519' ? (this.type === 'public' ? DER.edPub : DER.edPriv) : this.type === 'public' ? DER.xPub : DER.xPriv
    return Buffer.concat([Buffer.from(prefix, 'hex'), buf(this.raw)])
  }
}

const publicOf = (k: KeyObject): KeyObject =>
  new KeyObject('public', k.kind, k.kind === 'ed25519' ? N().edPublic(k.raw) : N().xPublic(k.raw))

export function generateKeyPairSync(kind: string): { publicKey: KeyObject; privateKey: KeyObject } {
  if (kind !== 'ed25519' && kind !== 'x25519') throw new Error(`Key type not supported: ${kind}`)
  const privateKey = new KeyObject('private', kind, N().randomBytes(32))
  return { privateKey, publicKey: publicOf(privateKey) }
}

function fromDer(der: Uint8Array, type: 'public' | 'private'): KeyObject {
  const hex = Buffer.from(der).toString('hex')
  const want = type === 'public' ? [['ed25519', DER.edPub], ['x25519', DER.xPub]] : [['ed25519', DER.edPriv], ['x25519', DER.xPriv]]
  for (const [kind, prefix] of want) if (hex.startsWith(prefix) && hex.length === prefix.length + 64) return new KeyObject(type, kind as Kind, der.subarray(der.byteLength - 32))
  throw new Error('Unsupported key (only raw Ed25519 / X25519 DER here)')
}

type KeyInput = KeyObject | { key: Bytes | KeyObject; format?: string; type?: string } | string
export function createPrivateKey(k: KeyInput): KeyObject {
  if (k instanceof KeyObject) return k
  if (typeof k === 'string') throw new Error('PEM private keys are not supported on iOS')
  if (k.key instanceof KeyObject) return k.key
  return fromDer(bytes(k.key), 'private')
}
export function createPublicKey(k: KeyInput): KeyObject {
  if (k instanceof KeyObject) return k.type === 'private' ? publicOf(k) : k
  if (typeof k === 'string') throw new Error('PEM public keys are not supported here')
  if (k.key instanceof KeyObject) return createPublicKey(k.key)
  return fromDer(bytes(k.key), 'public')
}

export function sign(alg: null | undefined | string, data: Bytes, key: KeyInput): Buffer {
  const k = createPrivateKey(key)
  if (k.kind !== 'ed25519') throw new Error('Only Ed25519 signing is supported')
  return buf(N().edSign(k.raw, bytes(data)))
}

export function verify(alg: null | undefined | string, data: Bytes, key: KeyInput, sig: Bytes): boolean {
  const k = createPublicKey(key)
  if (k.kind !== 'ed25519') throw new Error('Only Ed25519 verification is supported')
  return N().edVerify(k.raw, bytes(data), bytes(sig))
}

export function diffieHellman(o: { privateKey: KeyObject; publicKey: KeyObject }): Buffer {
  if (o.privateKey.kind !== 'x25519' || o.publicKey.kind !== 'x25519') throw new Error('Only X25519 is supported')
  return buf(N().xShared(o.privateKey.raw, o.publicKey.raw))
}

// ---------- RSA-OAEP (developer recovery: encrypt to the developer's public key) ----------

export const constants = { RSA_PKCS1_OAEP_PADDING: 4, RSA_PKCS1_PADDING: 1 }

export function publicEncrypt(k: { key: string; padding?: number; oaepHash?: string }, data: Bytes): Buffer {
  if (k.padding !== constants.RSA_PKCS1_OAEP_PADDING || (k.oaepHash ?? 'sha1').toLowerCase() !== 'sha256')
    throw new Error('Only RSA-OAEP with SHA-256 is supported')
  const b64 = k.key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  return buf(N().rsaOaepSha256(u8(b64, 'base64'), bytes(data)))
}

export const webcrypto = globalThis.crypto

const crypto = {
  randomBytes, randomUUID, randomInt, getRandomValues, createHash, createCipheriv, createDecipheriv, scrypt, hkdfSync, KeyObject,
  generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify, diffieHellman, constants, publicEncrypt, webcrypto
}
export default crypto
