// Node's `zlib` gzip, on the iPhone's built-in zlib.
import type { Buffer } from 'buffer'
import { N } from '../native'
import { buf, u8 } from './fs'

export const gzipSync = (d: Uint8Array | string): Buffer => buf(N().gzip(u8(d)))
export const gunzipSync = (d: Uint8Array, o?: { maxOutputLength?: number }): Buffer => buf(N().gunzip(u8(d), o?.maxOutputLength ?? 2 ** 31 - 1))

export default { gzipSync, gunzipSync }
