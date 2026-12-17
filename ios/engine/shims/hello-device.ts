/*
 * The same functions as windows/src/main/hello-device.ts, on iPhone/iPad (build.mjs puts this file in its place): the password
 * is kept in Apple's Keychain, on this device only, and iOS gives it back only after Face ID, Touch ID or the passcode.
 */
import { AppError } from '../../../windows/src/main/errors'
import { later, N } from '../native'

export type HelloKind = 'hello' | 'face' | 'touch' | 'code'

const errors: Record<string, string> = { BIO_CANCEL: 'hello_cancelled', BIO_LOST: 'hello_lost' }
const known = (e: unknown): never => {
  throw new AppError(errors[(e as { code?: string }).code ?? ''] ?? 'hello_failed')
}

export async function helloKind(): Promise<HelloKind | null> {
  return (N().bioKind() as HelloKind) || null
}
export async function helloSeal(name: string, secret: string, reason: string): Promise<string> {
  await later<boolean>((id) => N().bioSave(name, secret, reason, id)).catch(known)
  return ''
}
export async function helloOpen(name: string, _blob: string, reason: string): Promise<string> {
  return later<string>((id) => N().bioLoad(name, reason, id)).catch(known)
}
export async function helloForget(name: string): Promise<void> {
  N().bioDelete(name)
}
