/**
 * Errors and warnings of this run, for the developer screens (memory only, the last 300). File names are cut out:
 * a receipt's file name can hold a patient's name, and the developer only sees the app's health.
 */
export interface DevLogEntry {
  at: string
  level: 'error' | 'warn'
  text: string
}

const MAX = 300
const entries: DevLogEntry[] = []

/** C:\...\folder\file.pdf -> C:\...\folder\… ; /a/b/c.txt -> /a/b/… */
export function hidePaths(s: string): string {
  return s
    // Folder and file names may hold spaces ("A-0003 Sara Ali.pdf"). The app's own code files stay (error traces).
    .replace(/((?:[A-Za-z]:|\\\\[^\\'"<>|\n]+)\\(?:[^\\'"<>|\n]+\\)*)([^\\'"<>|\n]+?\.([A-Za-z0-9]{1,5}))\b/g, keep)
    .replace(/((?:\/[^/'"<>|\n]+)+\/)([^/'"<>|\n]+?\.([A-Za-z0-9]{1,5}))\b/g, keep)
}

const CODE = /^(js|cjs|mjs|ts|tsx|node|asar|html)$/i
function keep(_all: string, dir: string, file: string, ext: string): string {
  return dir + (CODE.test(ext) ? file : '…')
}

function text(args: unknown[]): string {
  return args
    .map((a) => (a instanceof Error ? `${a.name}: ${a.message}${a.stack ? '\n' + a.stack.split('\n').slice(1, 6).join('\n') : ''}` : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a) } catch { return String(a) } })()))
    .join(' ')
    .slice(0, 4000)
}

export function devLog(level: DevLogEntry['level'], ...args: unknown[]): void {
  entries.push({ at: new Date().toISOString(), level, text: hidePaths(text(args)) })
  if (entries.length > MAX) entries.splice(0, entries.length - MAX)
}

export const devLogEntries = (): DevLogEntry[] => [...entries].reverse()

let started = false
/** Keeps a copy of everything written with console.error / console.warn, and of crashes that were not caught. */
export function startDevLog(): void {
  if (started) return
  started = true
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      devLog(level, ...args)
      original(...args)
    }
  }
  // A monitor only watches: what the app does on a crash stays exactly as before.
  process.on('uncaughtExceptionMonitor', (e) => devLog('error', 'Uncaught:', e))
}
