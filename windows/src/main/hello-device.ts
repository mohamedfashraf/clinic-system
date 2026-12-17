import { execFile } from 'child_process'
import { hkdfSync, randomBytes } from 'crypto'
import { join } from 'path'
import { decryptBuffer, encryptBuffer } from './crypto'
import { AppError } from './errors'

/*
 * The fingerprint / face / PIN of this device, Windows side (iPhone/iPad: ios/engine/shims/hello-device.ts, same functions).
 *
 * Windows Hello keeps a private key that only signs after the person's fingerprint, face or PIN. Its signature of a random
 * text is always the same, and nobody can make it without Hello: the key that locks the password comes from that signature.
 * So the saved file is useless on its own, also to someone who copies the whole disk.
 *
 * Reached through Windows' own PowerShell (every Windows 10/11 has it), because Electron has no door to it.
 */
export type HelloKind = 'hello' | 'face' | 'touch' | 'code'

// No double quotes in here: it travels as one command line argument. Input comes in environment variables.
const SCRIPT = `
$ErrorActionPreference='Stop'
try {
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$M=[Windows.Security.Credentials.KeyCredentialManager,Windows.Security.Credentials,ContentType=WindowsRuntime]
$KC=[Windows.Security.Credentials.KeyCredential,Windows.Security.Credentials,ContentType=WindowsRuntime]
$RR=[Windows.Security.Credentials.KeyCredentialRetrievalResult,Windows.Security.Credentials,ContentType=WindowsRuntime]
$OR=[Windows.Security.Credentials.KeyCredentialOperationResult,Windows.Security.Credentials,ContentType=WindowsRuntime]
$CO=[Windows.Security.Credentials.KeyCredentialCreationOption,Windows.Security.Credentials,ContentType=WindowsRuntime]
$CB=[Windows.Security.Cryptography.CryptographicBuffer,Windows.Security.Cryptography,ContentType=WindowsRuntime]
$IB=[Windows.Storage.Streams.IBuffer,Windows.Storage.Streams,ContentType=WindowsRuntime]
$X=[System.WindowsRuntimeSystemExtensions].GetMethods()|Where-Object{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1}
$asOp=$X|Where-Object{$_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'}|Select-Object -First 1
$asAct=$X|Where-Object{-not $_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'}|Select-Object -First 1
$sh=New-Object -ComObject WScript.Shell
function Wait-Task($k){
  $front=0
  while(-not $k.Wait(150)){
    if($front -lt 3){ foreach($p in @(Get-Process CredentialUIBroker -ErrorAction SilentlyContinue)){ if($sh.AppActivate($p.Id)){ $front++ } } }
  }
}
function Wait-Op($op,$t){ $k=$asOp.MakeGenericMethod($t).Invoke($null,@($op)); Wait-Task $k; $k.Result }
$name=$env:CM_HELLO_NAME
if($env:CM_HELLO_OP -eq 'supported'){ 'OK:'+(Wait-Op ($M::IsSupportedAsync()) ([bool])) }
elseif($env:CM_HELLO_OP -eq 'delete'){ Wait-Task ($asAct.Invoke($null,@($M::DeleteAsync($name)))); 'OK:' }
else {
  if($env:CM_HELLO_OP -eq 'create'){ $r=Wait-Op ($M::RequestCreateAsync($name,$CO::ReplaceExisting)) $RR }
  else { $r=Wait-Op ($M::OpenAsync($name)) $RR }
  if([int]$r.Status -ne 0){ 'ERR:'+$r.Status }
  else {
    $in=$CB::DecodeFromBase64String($env:CM_HELLO_TEXT)
    $s=Wait-Op ($KC.GetMethod('RequestSignAsync').Invoke($r.Credential.PSObject.BaseObject,[object[]]@($in.PSObject.BaseObject))) $OR
    if([int]$s.Status -ne 0){ 'ERR:'+$s.Status }
    else { 'OK:'+$CB.GetMethod('EncodeToBase64String').Invoke($null,[object[]]@($s.Result.PSObject.BaseObject)) }
  }
}
} catch { 'ERR:Failed '+$_.Exception.Message }
`

function hello(op: 'supported' | 'delete' | 'create' | 'sign', name = '', text?: Buffer): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, CM_HELLO_OP: op, CM_HELLO_NAME: name, CM_HELLO_TEXT: text?.toString('base64') ?? '' }
  // One set by a newer PowerShell breaks Windows' own.
  for (const k of Object.keys(env)) if (k.toLowerCase() === 'psmodulepath') delete env[k]
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const timeout = op === 'create' || op === 'sign' ? 120_000 : 15_000
  return new Promise((resolve, reject) => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { env, windowsHide: true, timeout }, (err, out) => {
      const line = String(out ?? '').split(/\r?\n/).find((l) => /^(OK|ERR):/.test(l)) ?? ''
      if (line.startsWith('OK:')) return resolve(line.slice(3).trim())
      const why = line.slice(4).trim()
      if (/^(UserCanceled|UserPrefersPassword)$/.test(why) || err?.killed) return reject(new AppError('hello_cancelled'))
      if (why === 'NotFound') return reject(new AppError('hello_lost'))
      console.error('[hello]', op, why || err?.code)
      reject(new AppError('hello_failed'))
    })
  })
}

const keyFrom = (signature: string, text: Buffer): Buffer =>
  Buffer.from(hkdfSync('sha256', Buffer.from(signature, 'base64'), text, 'clinic-manager hello login', 32))

let supported = false
/** What this device has, or null. `known`: someone already uses it here, so there is no need to ask Windows. */
export async function helloKind(known = false): Promise<HelloKind | null> {
  if (process.platform !== 'win32') return null
  if (!known && !supported) supported = await hello('supported').then((r) => r === 'True', () => false)
  return known || supported ? 'hello' : null
}

/** Locks `secret` to this device's Hello. Returns what must be kept to open it again. */
export async function helloSeal(name: string, secret: string, _reason: string): Promise<string> {
  const text = randomBytes(32)
  const key = keyFrom(await hello('create', name, text), text)
  return Buffer.concat([text, encryptBuffer(key, Buffer.from(secret, 'utf8'))]).toString('base64')
}

export async function helloOpen(name: string, blob: string, _reason: string): Promise<string> {
  const b = Buffer.from(blob, 'base64')
  const text = b.subarray(0, 32)
  const key = keyFrom(await hello('sign', name, text), text)
  try {
    return decryptBuffer(key, b.subarray(32)).toString('utf8')
  } catch {
    throw new AppError('hello_lost')
  }
}

export async function helloForget(name: string): Promise<void> {
  await hello('delete', name).catch(() => {})
}
