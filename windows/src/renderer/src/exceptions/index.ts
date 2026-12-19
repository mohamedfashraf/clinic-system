/**
 * The screens' side of error handling (the shared side, the same on every device, is in src/shared/exceptions).
 * - reason-text.ts: any error -> plain words for the screen
 * - CrashGuard.tsx: a page that breaks shows "This page had a problem" + reload, never a blank window
 * - watchStrayErrors: errors nobody caught go to the developer log, never as raw text on screen
 */
export { reasonText, codeText } from './reason-text'
export { CrashGuard } from './CrashGuard'

let watching = false
export function watchStrayErrors(): void {
  if (watching) return
  watching = true
  window.addEventListener('unhandledrejection', (e) => console.error('[unhandled]', e.reason))
  window.addEventListener('error', (e) => console.error('[uncaught]', e.error ?? e.message))
}
