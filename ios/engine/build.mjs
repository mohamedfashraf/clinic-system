// Bundles the engine (windows/src/main + ./shims) into one file for iOS: node ios/engine/build.mjs <out.js>
import { createRequire } from 'module'
import { readFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const win = resolve(here, '../../windows')
const require = createRequire(join(win, 'package.json'))
const esbuild = require('esbuild')
const out = process.argv[2] ?? join(here, '../build/engine.js')
const version = JSON.parse(readFileSync(join(win, 'package.json'), 'utf8')).version

const shim = (f) => join(here, 'shims', f)
await esbuild.build({
  entryPoints: [join(here, 'entry.ts')],
  outfile: out,
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  target: 'safari17',
  mainFields: ['module', 'main'],
  nodePaths: [join(win, 'node_modules')],
  alias: {
    electron: shim('electron.ts'),
    fs: shim('fs.ts'),
    path: shim('path.ts'),
    os: shim('os.ts'),
    crypto: shim('crypto.ts'),
    zlib: shim('zlib.ts'),
    'better-sqlite3-multiple-ciphers': shim('sqlite.ts'),
    'electron-updater': shim('stubs.ts'),
    nodemailer: shim('stubs.ts'),
    '@shared': join(win, 'src/shared')
  },
  // The fingerprint/face login is the one file of the engine that iOS does its own way.
  plugins: [{ name: 'hello', setup: (b) => b.onResolve({ filter: /\/hello-device$/ }, () => ({ path: shim('hello-device.ts') })) }],
  define: { __APP_VERSION__: JSON.stringify(version), __dirname: '"/"' },
  legalComments: 'none',
  sourcemap: false,
  logLevel: 'warning'
})
console.log(`engine ${version} -> ${out}`)
