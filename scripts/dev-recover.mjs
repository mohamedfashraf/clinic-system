// Developer recovery tool. Turns a clinic's request code into a one-time recovery code.
//
//   npm run recover                        reads the request code from the clipboard
//   node scripts/dev-recover.mjs "CMR1-..." [path/to/developer-private-key.pem]
//
// The private key never goes into this repo.
// Default location: C:\Users\<you>\ClinicManager-DeveloperKey\developer-private-key.pem
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'

let [request, keyArg] = process.argv.slice(2)

// No code given: take it from the clipboard (copy the clinic's WhatsApp message first).
if (!request) {
  try {
    request = execSync('powershell -NoProfile -Command Get-Clipboard', { encoding: 'utf8' })
  } catch {
    request = ''
  }
  if (!request.includes('CMR1-')) {
    console.error('')
    console.error("Copy the clinic's request code (it starts with CMR1-) first, then run this again.")
    console.error('Or type it: node scripts/dev-recover.mjs "CMR1-..."')
    console.error('')
    process.exit(1)
  }
  request = request.slice(request.indexOf('CMR1-'))
  console.log('Using the request code from the clipboard.')
}

const keyPath = keyArg || path.join(os.homedir(), 'ClinicManager-DeveloperKey', 'developer-private-key.pem')
// Keep only the code itself: drop "CMR1-", spaces, line breaks and any text after it.
const blob = request.trim().replace(/^CMR1-/, '').split(/\s+/)[0].replace(/[^A-Za-z0-9_-]/g, '')

try {
  const code = crypto
    .privateDecrypt(
      { key: fs.readFileSync(keyPath, 'utf8'), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(blob, 'base64url')
    )
    .toString('utf8')
  console.log('')
  console.log('Recovery code for this clinic (works once):')
  console.log('')
  console.log('   ' + code)
  console.log('')
  console.log('Tell the clinic: Forgot password -> type this code, the username, and a new password.')
  console.log('')
} catch (e) {
  console.error('Could not read the request code. Check it was copied completely and that the key is correct.')
  console.error(e.message)
  process.exit(1)
}
