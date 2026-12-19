/**
 * All error handling in one place, shared by the Windows app and the iPhone/iPad app.
 * - reasons.ts: any technical error -> one plain reason (no internet, disk full, file in use...)
 * - retry.ts: one quiet second try after a short internet blip
 * - app-error.ts: the app's own errors, translated on screen (errors.<code>)
 * The screens' side (messages, the crash screen) is in renderer/src/exceptions.
 */
export { REASONS, reasonOf, isTransient, type Reason } from './reasons'
export { retryOnce } from './retry'
export { AppError, assert, failed } from './app-error'
