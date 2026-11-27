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
