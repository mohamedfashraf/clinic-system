// Draws ios/app-icon.png: the Windows icon's cross on a black square that fills the whole tile (iOS rounds the
// corners itself; transparent corners would show white). Run: node ios/make-icon.mjs ios/app-icon.png
import { writeFileSync } from 'fs'
import { deflateSync } from 'zlib'
// The Windows icon's cross, scaled so its black tile fills the square edge to edge (iOS rounds the corners itself).
const N = 1024, s = 1024 / 480, m = (v) => (v - 16) * s
const rr = (x, y, x0, y0, x1, y1, r) => { const cx = Math.max(x0 + r, Math.min(x, x1 - r)), cy = Math.max(y0 + r, Math.min(y, y1 - r)); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= x0 && x <= x1 && y >= y0 && y <= y1 }
const R = 14 * s
const white = (x, y) => (rr(x, y, m(216), m(117), m(296), m(395), R) || rr(x, y, m(117), m(216), m(395), m(296), R)) && (x - 512) ** 2 + (y - 512) ** 2 > (26 * s) ** 2
const raw = Buffer.alloc(N * (N * 3 + 1))
const SS = 4
for (let y = 0; y < N; y++) {
  raw[y * (N * 3 + 1)] = 0
  for (let x = 0; x < N; x++) {
    let w = 0
    for (let i = 0; i < SS; i++) for (let j = 0; j < SS; j++) if (white(x + (i + 0.5) / SS, y + (j + 0.5) / SS)) w++
    const v = Math.round(0x11 + (255 - 0x11) * (w / (SS * SS)))
    const o = y * (N * 3 + 1) + 1 + x * 3
    raw[o] = raw[o + 1] = raw[o + 2] = v
  }
}
const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 2
writeFileSync(process.argv[2], Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
