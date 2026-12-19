import i18n from '../i18n'
import { reasonOf } from '@shared/exceptions'

/**
 * Any error, error code or stored error text (an old receipt's email error, a backup error) in plain words.
 * Screens use this and never print the technical text itself.
 */
export function reasonText(e: unknown): string {
  return i18n.t(`reasons.${reasonOf(e)}`)
}

/** An app error code (errors.<code>) or a reason, in words: 'receipt_file_missing', 'full', or older raw text. */
export function codeText(code: string): string {
  return i18n.exists(`errors.${code}`) ? i18n.t(`errors.${code}`, { reason: reasonText('unknown') }) : reasonText(code)
}
