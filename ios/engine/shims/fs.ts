// Node's `fs` (the synchronous calls the engine uses), on the iPhone's files.
import { Buffer } from 'buffer'
import { N } from '../native'

export const buf = (u: Uint8Array): Buffer => Buffer.from(u.buffer, u.byteOffset, u.byteLength)
export const u8 = (b: Uint8Array | ArrayBuffer | string, enc: BufferEncoding = 'utf8'): Uint8Array => {
  if (typeof b === 'string') {
    const x = Buffer.from(b, enc)
    return new Uint8Array(x.buffer, x.byteOffset, x.byteLength)
  }
  if (b instanceof ArrayBuffer) return new Uint8Array(b)
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
}
const encOf = (o: unknown): BufferEncoding | null =>
  typeof o === 'string' ? (o as BufferEncoding) : o && typeof o === 'object' && 'encoding' in o ? ((o as { encoding: BufferEncoding }).encoding ?? null) : null
const p = (x: unknown): string => String(x)

export function existsSync(path: unknown): boolean {
  try {
    return N().exists(p(path))
  } catch {
    return false
  }
}

export function readFileSync(path: unknown, opts?: unknown): Buffer | string {
  const b = buf(N().read(p(path)))
  const enc = encOf(opts)
  return enc ? b.toString(enc) : b
}

export function writeFileSync(path: unknown, data: string | Uint8Array, opts?: unknown): void {
  const enc = encOf(opts) ?? 'utf8'
  const append = !!(opts && typeof opts === 'object' && (opts as { flag?: string }).flag?.startsWith('a'))
  N().write(p(path), u8(data, enc), append)
}

export function appendFileSync(path: unknown, data: string | Uint8Array, opts?: unknown): void {
  N().write(p(path), u8(data, encOf(opts) ?? 'utf8'), true)
}

export function mkdirSync(path: unknown, opts?: { recursive?: boolean }): void {
  N().mkdir(p(path), !!opts?.recursive)
}

export function readdirSync(path: unknown): string[] {
  return N().readdir(p(path))
}

export class Stats {
  size: number
  mtimeMs: number
  birthtimeMs: number
  mtime: Date
  birthtime: Date
  ctime: Date
  atime: Date
  private dir: boolean
  private file: boolean
  constructor(s: { size: number; mtimeMs: number; birthtimeMs: number; dir: boolean; file: boolean }) {
    this.size = s.size
    this.mtimeMs = s.mtimeMs
    this.birthtimeMs = s.birthtimeMs
    this.mtime = new Date(s.mtimeMs)
    this.ctime = new Date(s.mtimeMs)
    this.atime = new Date(s.mtimeMs)
    this.birthtime = new Date(s.birthtimeMs)
    this.dir = s.dir
    this.file = s.file
  }
  isDirectory(): boolean {
    return this.dir
  }
  isFile(): boolean {
    return this.file
  }
  isSymbolicLink(): boolean {
    return false
  }
}

export function statSync(path: unknown, opts?: { throwIfNoEntry?: boolean }): Stats | undefined {
  try {
    return new Stats(N().stat(p(path)))
  } catch (e) {
    if (opts?.throwIfNoEntry === false && (e as { code?: string }).code === 'ENOENT') return undefined
    throw e
  }
}
export const lstatSync = statSync

export function unlinkSync(path: unknown): void {
  N().unlink(p(path))
}

export function renameSync(from: unknown, to: unknown): void {
  N().rename(p(from), p(to))
}

export function copyFileSync(from: unknown, to: unknown): void {
  N().copy(p(from), p(to))
}

export function rmSync(path: unknown, opts?: { recursive?: boolean; force?: boolean }): void {
  N().rm(p(path), !!opts?.recursive, !!opts?.force)
}

export function openSync(path: unknown, flags: string = 'r'): number {
  return N().open(p(path), flags)
}

export function readSync(fd: number, target: Uint8Array, offset = 0, length = target.byteLength - offset, position: number | null = null): number {
  const got = N().readFd(fd, length, position ?? -1)
  target.set(got, offset)
  return got.byteLength
}

export function writeSync(fd: number, data: string | Uint8Array, offset?: number, length?: number, position?: number | null): number {
  let bytes = u8(data)
  if (typeof data !== 'string' && (offset !== undefined || length !== undefined)) {
    const o = offset ?? 0
    bytes = bytes.subarray(o, o + (length ?? bytes.byteLength - o))
  }
  return N().writeFd(fd, bytes, position ?? -1)
}

export function closeSync(fd: number): void {
  N().closeFd(fd)
}

export function fsyncSync(fd: number): void {
  N().fsyncFd(fd)
}

const fs = {
  existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, statSync, lstatSync, unlinkSync, renameSync,
  copyFileSync, rmSync, openSync, readSync, writeSync, closeSync, fsyncSync, Stats
}
export default fs
