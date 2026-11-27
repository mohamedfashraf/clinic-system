// Developer recovery tool. Turns a clinic's request code into a one-time recovery code.
//   node scripts/dev-recover.mjs "CMR1-...." [path/to/developer-private-key.pem]
// The private key never goes into this repo. Default location: C:\\Users\\<you>\\ClinicManager-DeveloperKey\\developer-private-key.pem
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const [request, keyArg] = process.argv.slice(2)
if (!request) {
  console.error('Usage: node scripts/dev-recover.mjs "<request code>" [private-key.pem]')
  process.exit(1)
}
const keyPath = keyArg || path.join(os.homedir(), 'ClinicManager-DeveloperKey', 'developer-private-key.pem')
const blob = request.trim().replace(/\s+/g, '').replace(/^CMR1-/, '')
try {
  const code = crypto
    .privateDecrypt(
      { key: fs.readFileSync(keyPath, 'utf8'), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(blob, 'base64url')
    )
    .toString('utf8')
  console.log('\nRecovery code for this clinic (works once):\n\n   ' + code + '\n')
  console.log('Tell the clinic: Forgot password -> type this code, the username, and a new password.\n')
} catch (e) {
  console.error('Could not read the request code. Check it was copied completely and that the key is correct.\n' + e.message)
  process.exit(1)
}
