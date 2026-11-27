import crypto from 'crypto'

// scrypt parameters: ~100ms per derivation, strong against brute force.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }

export interface Wrapped {
  salt: string
  iv: string
  tag: string
  data: string
}

export function deriveKey(secret: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    crypto.scrypt(secret.normalize('NFKC'), salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)))
  )
}

export function randomKey(): Buffer {
  return crypto.randomBytes(32)
}

export function encryptBuffer(key: Buffer, plain: Buffer): Buffer {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), data])
}

export function decryptBuffer(key: Buffer, blob: Buffer): Buffer {
  const iv = blob.subarray(0, 12)
  const tag = blob.subarray(12, 28)
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(blob.subarray(28)), d.final()])
}

/** Encrypt the master key with a key derived from `secret` (a password or recovery code). */
export async function wrapKey(masterKey: Buffer, secret: string): Promise<Wrapped> {
  const salt = crypto.randomBytes(16)
  const k = await deriveKey(secret, salt)
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', k, iv)
  const data = Buffer.concat([c.update(masterKey), c.final()])
  return {
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'),
    data: data.toString('base64')
  }
}

/** Returns the master key, or null if `secret` is wrong (GCM auth tag check fails). */
export async function unwrapKey(w: Wrapped, secret: string): Promise<Buffer | null> {
  try {
    const k = await deriveKey(secret, Buffer.from(w.salt, 'base64'))
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(w.iv, 'base64'))
    d.setAuthTag(Buffer.from(w.tag, 'base64'))
    return Buffer.concat([d.update(Buffer.from(w.data, 'base64')), d.final()])
  } catch {
    return null
  }
}

// No 0/O/1/I/L to avoid confusion when typing the code back in.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** 24-character recovery code shown as XXXX-XXXX-XXXX-XXXX-XXXX-XXXX. */
export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(24)
  let s = ''
  for (let i = 0; i < 24; i++) s += ALPHABET[bytes[i] % ALPHABET.length]
  return s.match(/.{4}/g)!.join('-')
}

export function normalizeRecoveryCode(code: string): string {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return (clean.match(/.{1,4}/g) ?? []).join('-')
}

export function passwordIsStrong(pw: string): boolean {
  return typeof pw === 'string' && pw.length >= 8
}
