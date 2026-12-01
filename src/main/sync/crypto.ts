import crypto from 'crypto'
import { gunzipSync, gzipSync } from 'zlib'

/*
 * What leaves the laptop. Every message is compressed, encrypted with the clinic's sync key and signed by the laptop, so
 * the service can't read, change or invent one.
 */

export interface Keys {
  /** Ed25519: signs. X25519: receives new sync keys. Raw, hex. */
  signPub: string
  signPriv: string
  boxPub: string
  boxPriv: string
  /** The key of the invitation this laptop came with: what was sent to it before everyone knew its own key. */
  old?: { boxPub: string; boxPriv: string }
}

const rawPub = (k: crypto.KeyObject): string => k.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex')
const rawPriv = (k: crypto.KeyObject): string => k.export({ type: 'pkcs8', format: 'der' }).subarray(-32).toString('hex')
const DER = { edPub: '302a300506032b6570032100', edPriv: '302e020100300506032b657004220420', xPub: '302a300506032b656e032100', xPriv: '302e020100300506032b656e04220420' }
const pubKey = (kind: 'ed' | 'x', hex: string): crypto.KeyObject => crypto.createPublicKey({ key: Buffer.from(DER[`${kind}Pub`] + hex, 'hex'), format: 'der', type: 'spki' })
const privKey = (kind: 'ed' | 'x', hex: string): crypto.KeyObject => crypto.createPrivateKey({ key: Buffer.from(DER[`${kind}Priv`] + hex, 'hex'), format: 'der', type: 'pkcs8' })

export function makeKeys(): Keys {
  const s = crypto.generateKeyPairSync('ed25519')
  const b = crypto.generateKeyPairSync('x25519')
  return { signPub: rawPub(s.publicKey), signPriv: rawPriv(s.privateKey), boxPub: rawPub(b.publicKey), boxPriv: rawPriv(b.privateKey) }
}

export const randomId = (): string => crypto.randomBytes(16).toString('hex')
export const sign = (k: Pick<Keys, 'signPriv'>, data: string | Buffer): string => crypto.sign(null, Buffer.from(data as string), privKey('ed', k.signPriv)).toString('hex')
export function check(pub: string, sig: string, data: string | Buffer): boolean {
  try {
    return crypto.verify(null, Buffer.from(data as string), pubKey('ed', pub), Buffer.from(sig, 'hex'))
  } catch {
    return false
  }
}

export function seal(key: Buffer, plain: Buffer, about: string): Buffer {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(Buffer.from(about))
  const body = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body])
}

export function unseal(key: Buffer, blob: Buffer, about: string): Buffer {
  if (blob.length < 28) throw new Error('short')
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12), { authTagLength: 16 })
  d.setAAD(Buffer.from(about))
  d.setAuthTag(blob.subarray(12, 28))
  return Buffer.concat([d.update(blob.subarray(28)), d.final()])
}

/** The text that ties a message to its clinic, its sender and itself: it can't be moved or replayed as another one. */
const about = (clinic: string, dev: string, id: string, epoch: number): string => ['msg', clinic, dev, id, epoch].join('|')

export function packMessage(m: unknown, o: { clinic: string; dev: string; id: string; epoch: number; key: Buffer; keys: Pick<Keys, 'signPriv'> }): Buffer {
  const a = about(o.clinic, o.dev, o.id, o.epoch)
  const body = seal(o.key, gzipSync(Buffer.from(JSON.stringify(m), 'utf8')), a)
  const sig = sign(o.keys, Buffer.concat([Buffer.from(a), body]))
  const head = Buffer.from(JSON.stringify({ id: o.id, e: o.epoch, sig }))
  const len = Buffer.alloc(2)
  len.writeUInt16BE(head.length)
  return Buffer.concat([len, head, body])
}

export function readHead(raw: Buffer): { id: string; e: number; sig: string; body: Buffer } {
  const n = raw.readUInt16BE(0)
  const h = JSON.parse(raw.subarray(2, 2 + n).toString('utf8')) as { id: string; e: number; sig: string }
  return { ...h, body: raw.subarray(2 + n) }
}

const MAX_PLAIN = 64 * 1024 * 1024
export function openMessage(raw: Buffer, o: { clinic: string; dev: string; pub: string; key: (epoch: number) => Buffer | undefined }): unknown {
  const h = readHead(raw)
  const a = about(o.clinic, o.dev, h.id, h.e)
  if (!check(o.pub, h.sig, Buffer.concat([Buffer.from(a), h.body]))) throw new Error('bad_signature')
  const key = o.key(h.e)
  if (!key) throw new Error('no_key')
  return JSON.parse(gunzipSync(unseal(key, h.body, a), { maxOutputLength: MAX_PLAIN }).toString('utf8'))
}

/** Give a key to one laptop: only its private key opens it. */
export function wrapFor(boxPub: string, secret: Buffer, label: string): string {
  const eph = crypto.generateKeyPairSync('x25519')
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: pubKey('x', boxPub) })
  const k = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(boxPub, 'hex'), 'wrap|' + label, 32))
  return rawPub(eph.publicKey) + seal(k, secret, label).toString('hex')
}

export function unwrapMine(keys: Keys, wrapped: string, label: string): Buffer {
  const open = (k: { boxPub: string; boxPriv: string }): Buffer => {
    const shared = crypto.diffieHellman({ privateKey: privKey('x', k.boxPriv), publicKey: pubKey('x', wrapped.slice(0, 64)) })
    const key = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(k.boxPub, 'hex'), 'wrap|' + label, 32))
    return unseal(key, Buffer.from(wrapped.slice(64), 'hex'), label)
  }
  try {
    return open(keys)
  } catch (e) {
    if (!keys.old) throw e
    return open(keys.old)
  }
}

export const sha = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')

// ---------- invitations ----------

/**
 * Everything an invitation needs, from its 128 random bits. The service only ever gets the id and the public key, so it
 * can't open the package or use the invitation.
 */
export function inviteKeys(secret: string, clinic: string): { id: string; keys: Keys; pack: Buffer } {
  if (!/^[0-9a-f]{32}$/.test(secret)) throw new Error('bad_invite')
  const part = (what: string, n: number): Buffer => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'hex'), Buffer.from(clinic, 'hex'), 'invite|' + what, n))
  const signPriv = part('sign', 32).toString('hex'), boxPriv = part('box', 32).toString('hex')
  const pub = (kind: 'ed' | 'x', priv: string): string => rawPub(crypto.createPublicKey(privKey(kind, priv)))
  return { id: part('id', 16).toString('hex'), keys: { signPriv, boxPriv, signPub: pub('ed', signPriv), boxPub: pub('x', boxPriv) }, pack: part('pack', 32) }
}
