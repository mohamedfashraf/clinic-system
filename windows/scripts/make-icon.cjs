// Draws both app icons from the one logo (src/shared/logo.json). Run in windows/: npx electron scripts/make-icon.cjs
//   build/icon.png       512, rounded black tile with clear corners (Windows)
//   ../ios/app-icon.png  1024, black to every edge and no transparency (iOS rounds the corners itself)
const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('fs')
const { deflateSync } = require('zlib')
const { join } = require('path')
const { path } = require('../src/shared/logo.json')

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.disableHardwareAcceleration()

/** The tile on a 512 grid; the logo takes 62% of the tile's height. */
const tile = (inset, radius) => {
  const side = 512 - 2 * inset
  const s = (side * 0.62) / 221
  return `<rect x="${inset}" y="${inset}" width="${side}" height="${side}" rx="${radius}" fill="#111"/>
<path transform="translate(256 256) scale(${s}) translate(-128 -128)" d="${path}" fill="#fff"/>`
}
/** One piece of the picture (a window never gets taller than the screen, so the big icon is drawn in two halves). */
async function draw(size, body, top = 0, height = size) {
  const w = new BrowserWindow({ width: size, height, useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" style="display:block;margin-top:-${top}px">${body}</svg>`
  await w.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;overflow:hidden;background:transparent">${svg}</body>`))
  await new Promise((r) => setTimeout(r, 500))
  const img = await w.capturePage({ x: 0, y: 0, width: size, height })
  const got = img.getSize()
  if (got.width !== size || got.height !== height) throw new Error(`got ${got.width}x${got.height}, wanted ${size}x${height}`)
  return img
}
/** A PNG without an alpha channel. */
function rgb(parts, size) {
  const px = Buffer.concat(parts.map((p) => p.toBitmap())) // BGRA
  const raw = Buffer.alloc(size * (size * 3 + 1))
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let c = 0; c < 3; c++) raw[y * (size * 3 + 1) + 1 + x * 3 + c] = px[(y * size + x) * 4 + 2 - c]
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
app.whenReady().then(async () => {
  writeFileSync(join(__dirname, '..', 'build', 'icon.png'), (await draw(512, tile(16, 110))).toPNG())
  writeFileSync(join(__dirname, '..', '..', 'ios', 'app-icon.png'), rgb([await draw(1024, tile(0, 0), 0, 512), await draw(1024, tile(0, 0), 512, 512)], 1024))
  app.exit(0)
}).catch((e) => { console.error(e); app.exit(1) })
