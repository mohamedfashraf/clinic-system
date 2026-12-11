// Node's `path` for iOS (POSIX paths only).
export const sep = '/'
export const delimiter = ':'

export function normalize(p: string): string {
  if (!p) return '.'
  const abs = p.startsWith('/')
  const out: string[] = []
  for (const part of p.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop()
      else if (!abs) out.push('..')
    } else out.push(part)
  }
  const s = (abs ? '/' : '') + out.join('/')
  return s || (abs ? '/' : '.')
}

export const isAbsolute = (p: string): boolean => p.startsWith('/')
export const join = (...parts: string[]): string => normalize(parts.filter((x) => x !== '').join('/'))

export function resolve(...parts: string[]): string {
  let r = ''
  for (let i = parts.length - 1; i >= 0 && !r.startsWith('/'); i--) {
    const x = parts[i]
    if (x) r = r ? x + '/' + r : x
  }
  return normalize(r.startsWith('/') ? r : '/' + r)
}

export function dirname(p: string): string {
  const s = p.replace(/\/+$/, '')
  const i = s.lastIndexOf('/')
  if (i < 0) return '.'
  if (i === 0) return '/'
  return s.slice(0, i)
}

export function basename(p: string, ext?: string): string {
  const s = p.replace(/\/+$/, '')
  const b = s.slice(s.lastIndexOf('/') + 1)
  return ext && b.endsWith(ext) && b !== ext ? b.slice(0, -ext.length) : b
}

export function extname(p: string): string {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i <= 0 ? '' : b.slice(i)
}

export function parse(p: string): { root: string; dir: string; base: string; ext: string; name: string } {
  const base = basename(p)
  const ext = extname(p)
  return { root: p.startsWith('/') ? '/' : '', dir: p.includes('/') ? dirname(p) : '', base, ext, name: ext ? base.slice(0, -ext.length) : base }
}

export function relative(from: string, to: string): string {
  const a = resolve(from).split('/').filter(Boolean)
  const b = resolve(to).split('/').filter(Boolean)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
}

const path = { sep, delimiter, normalize, isAbsolute, join, resolve, dirname, basename, extname, parse, relative }
export const posix = path
export default path
