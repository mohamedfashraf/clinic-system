import { isTransient } from './reasons'

/**
 * Runs `fn`; when it fails with a short blip (the connection changed, a time-out, the server busy for a moment),
 * waits and tries exactly once more. Any other error, or a second failure, is thrown as it is.
 */
export async function retryOnce<T>(fn: () => Promise<T>, waitMs = 3000): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (!isTransient(e)) throw e
    await new Promise((r) => setTimeout(r, waitMs))
    return fn()
  }
}
