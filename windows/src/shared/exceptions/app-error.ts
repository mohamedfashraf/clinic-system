import { reasonOf } from './reasons'

/** An error whose `code` the renderer translates (errors.<code> in the i18n files). */
export class AppError extends Error {
  constructor(
    public code: string,
    public params?: Record<string, string | number>
  ) {
    super(code)
  }
}

export function assert(cond: unknown, code: string, params?: Record<string, string | number>): asserts cond {
  if (!cond) throw new AppError(code, params)
}

/**
 * Something outside the app failed (email, printing, a file, the disk). The raw error goes to the developer log;
 * the screen gets `code` with the plain reason (`{{reason}}` in the text).
 */
export function failed(code: string, err: unknown, params?: Record<string, string | number>): AppError {
  console.error(`[${code}]`, err)
  return new AppError(code, { ...params, reason: reasonOf(err) })
}
