import crypto from 'crypto'
import { generateRecoveryCode, wrapKey, type Wrapped } from './crypto'

/**
 * Developer recovery (last resort when BOTH the password and the recovery code are lost).
 *
 * Each install keeps a random "developer code" that unlocks the master key (devWrapped).
 * The code itself is stored only encrypted with the developer's PUBLIC key (devEscrow),
 * so only the developer's private key, kept outside this repo, can read it.
 * The clinic sends the escrow as a "request code"; the developer runs
 * scripts/dev-recover.mjs to get the developer code; the clinic types it into Forgot password.
 * After it is used, the app creates a new developer code, so each one works once.
 */
let DEV_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAyoLRKOVfhcWLcqCGhEYe
j+444X2sELEzPtqlucGM6asWpESSBRjsAxnkkfhGYLcX2v20ZSFI4fm1mXMBIunn
myC1700I6sVeL/UPUae6scWsPG0B+V6EUixplQJWlwpZdD3fMPXfKgKTyRJZ98TY
5S6YYp5xrkIZG+gDQgOoNhnaUL0mkPhWHii7mK9v3pJPC5ugur7Jx+lJJ5FdELov
r5n3mzf7XQXn+IfP/M7Q4FzJpAeI37Pxf695eIOebhOyB/Lfixc/y8DM3JvwWrCl
XmrcaLXYTnoYbQqdIVk9iMw1Aeh7ICkFZFnFWvWY5teqaQNdu5x55d5I4y6e9gFE
32lz/AYGIoPyQnSffVzAuuQ1YZLRxaNwI+xtNnJjW3B6x8k37VUU3sslXaApJhJT
m+jQDRKr+u4SlAF75OVxwNlbMHJ8BGlL/KRng3YmV972SZT8AXFwqBp02GWly5sP
iIDHCgn10kBGTQdzZY/tvp1AN40jCO3N6yPCJSkELpZDAgMBAAE=
-----END PUBLIC KEY-----`

/** Tests only. */
export function setDevPublicKey(pem: string): void {
  DEV_PUBLIC_KEY = pem
}

export const REQUEST_PREFIX = 'CMR1-'

export async function createDevEscrow(mk: Buffer): Promise<{ devWrapped: Wrapped; devEscrow: string }> {
  const code = generateRecoveryCode()
  const devEscrow = crypto
    .publicEncrypt({ key: DEV_PUBLIC_KEY, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(code, 'utf8'))
    .toString('base64url')
  return { devWrapped: await wrapKey(mk, code), devEscrow }
}
