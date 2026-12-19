/**
 * Every technical error (Node codes, Chromium net:: errors, SQLite codes, SMTP answers, HTTP statuses) becomes one
 * plain reason the screens can say in words (`reasons.<reason>` in the i18n files). Screens never show the raw text:
 * it goes to the developer log only.
 */
export const REASONS = ['offline', 'network', 'timeout', 'server', 'full', 'folder', 'denied', 'busy', 'email_login', 'unknown'] as const
export type Reason = (typeof REASONS)[number]

/** Tried in this order; the first that matches wins. */
const RULES: [Reason, RegExp][] = [
  // The connection changed or dropped for a moment (Wi-Fi reconnected, a VPN switched on/off).
  ['network', /ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_CONNECTION_(RESET|CLOSED|ABORTED)|ERR_EMPTY_RESPONSE|ERR_HTTP2|ERR_QUIC|ECONNRESET|ECONNABORTED|EPIPE|socket hang up|network ?error/i],
  // No internet at all, or the name cannot be looked up.
  ['offline', /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_ADDRESS_UNREACHABLE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ENETDOWN|getaddrinfo|offline|internet connection appears to be/i],
  ['timeout', /ERR_(CONNECTION_)?TIMED_OUT|ETIMEDOUT|ESOCKETTIMEDOUT|timed? ?out/i],
  ['server', /ECONNREFUSED|ERR_CONNECTION_REFUSED|\b(HttpError|status(Code)?)\W*5\d\d\b|\b5\d\d (Bad Gateway|Service Unavailable|Gateway Time-?out|Internal Server Error)/i],
  ['email_login', /EAUTH|Invalid login|Username and Password not accepted|\b535\b|authentication failed/i],
  ['full', /ENOSPC|SQLITE_FULL|disk (is )?full|not enough (disk )?space|no space left/i],
  ['folder', /ENOENT|ENOTDIR|ENODEV|ENXIO|SQLITE_CANTOPEN|no such file or directory|cannot find the path/i],
  ['busy', /EBUSY|SQLITE_BUSY|SQLITE_LOCKED|being used by another process|resource busy/i],
  ['denied', /EACCES|EPERM|EROFS|access is denied|permission denied|operation not permitted/i]
]

function textOf(e: unknown): string {
  if (e == null) return ''
  if (typeof e === 'string') return e
  const x = e as { code?: unknown; message?: unknown; responseCode?: unknown; statusCode?: unknown }
  return [x.code, x.responseCode, x.statusCode && `status ${x.statusCode}`, x.message].filter(Boolean).join(' ') || String(e)
}

/** The plain reason behind any error, error code or error text. A reason name passes through unchanged. */
export function reasonOf(e: unknown): Reason {
  if (typeof e === 'string' && (REASONS as readonly string[]).includes(e)) return e as Reason
  const s = textOf(e)
  for (const [reason, re] of RULES) if (re.test(s)) return reason
  return 'unknown'
}

/** Short blips that a second try a few seconds later usually gets past. */
export const isTransient = (e: unknown): boolean => ['network', 'timeout', 'server'].includes(reasonOf(e))
