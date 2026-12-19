import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { AppError, failed, isTransient, reasonOf, REASONS, retryOnce } from '../src/shared/exceptions'
import en from '../src/renderer/src/i18n/en'
import ar from '../src/renderer/src/i18n/ar'

const err = (message: string, code?: string): Error => Object.assign(new Error(message), code ? { code } : {})

describe('plain reasons (shared/exceptions)', () => {
  it('turns technical errors into one plain reason', () => {
    expect(reasonOf(err('net::ERR_NETWORK_CHANGED'))).toBe('network')
    expect(reasonOf(err('read ECONNRESET', 'ECONNRESET'))).toBe('network')
    expect(reasonOf(err('net::ERR_INTERNET_DISCONNECTED'))).toBe('offline')
    expect(reasonOf(err('getaddrinfo ENOTFOUND smtp.gmail.com', 'ENOTFOUND'))).toBe('offline')
    expect(reasonOf(err('connect ETIMEDOUT 1.2.3.4:443', 'ETIMEDOUT'))).toBe('timeout')
    expect(reasonOf(err('HttpError: 504 Gateway Time-out'))).toBe('server')
    expect(reasonOf(err('Invalid login: 535-5.7.8 Username and Password not accepted', 'EAUTH'))).toBe('email_login')
    expect(reasonOf(err('ENOSPC: no space left on device', 'ENOSPC'))).toBe('full')
    expect(reasonOf(err('database or disk is full', 'SQLITE_FULL'))).toBe('full')
    expect(reasonOf(err("ENOENT: no such file or directory, open 'E:\\x'", 'ENOENT'))).toBe('folder')
    expect(reasonOf(err('EBUSY: resource busy or locked', 'EBUSY'))).toBe('busy')
    expect(reasonOf(err('EPERM: operation not permitted', 'EPERM'))).toBe('denied')
    expect(reasonOf(err("Cannot read properties of undefined (reading 'x')"))).toBe('unknown')
    expect(reasonOf(undefined)).toBe('unknown')
    // Stored texts and reason names work too (old receipts' email errors, backup status).
    expect(reasonOf('getaddrinfo EAI_AGAIN smtp.gmail.com')).toBe('offline')
    expect(reasonOf('full')).toBe('full')
  })

  it('only short blips count as worth a second try', () => {
    expect(isTransient(err('net::ERR_NETWORK_CHANGED'))).toBe(true)
    expect(isTransient(err('x', 'ETIMEDOUT'))).toBe(true)
    expect(isTransient(err('no space', 'ENOSPC'))).toBe(false)
    expect(isTransient(err('net::ERR_INTERNET_DISCONNECTED'))).toBe(false)
  })

  it('tries a short blip exactly once more, and nothing else', async () => {
    let n = 0
    await expect(retryOnce(async () => (++n === 1 ? Promise.reject(err('net::ERR_NETWORK_CHANGED')) : 'ok'), 1)).resolves.toBe('ok')
    expect(n).toBe(2)
    n = 0
    await expect(retryOnce(async () => (++n, Promise.reject(err('net::ERR_NETWORK_CHANGED'))), 1)).rejects.toThrow('NETWORK_CHANGED')
    expect(n).toBe(2)
    n = 0
    await expect(retryOnce(async () => (++n, Promise.reject(err('disk', 'ENOSPC'))), 1)).rejects.toThrow()
    expect(n).toBe(1)
  })

  it('failed() keeps the reason for the screen, not the technical text', () => {
    const quiet = console.error
    console.error = () => {}
    try {
      const e = failed('email_failed', err('getaddrinfo ENOTFOUND smtp.gmail.com', 'ENOTFOUND'))
      expect(e).toBeInstanceOf(AppError)
      expect(e.params).toEqual({ reason: 'offline' })
    } finally {
      console.error = quiet
    }
  })
})

describe('no technical text on screen', () => {
  it('every reason has words in English and Arabic', () => {
    for (const r of REASONS) {
      expect(en.reasons[r], r).toBeTruthy()
      expect(ar.reasons[r], r).toBeTruthy()
    }
  })

  it('error texts say the reason, never the raw message', () => {
    const all = JSON.stringify(en) + JSON.stringify(ar)
    expect(all).not.toContain('{{message}}')
  })

  it('screens never print an error message or stored error text by hand', () => {
    const SRC = join(__dirname, '../src/renderer/src')
    const bad: string[] = []
    for (const dir of ['pages', 'components']) {
      for (const f of readdirSync(join(SRC, dir)).filter((x) => x.endsWith('.tsx'))) {
        readFileSync(join(SRC, dir, f), 'utf8').split('\n').forEach((line, i) => {
          // {e.message}, label={u.message}, {r.email_error}: use reasonText() / errorText() from exceptions / api.
          if (/[{=]\s*(e|err|error|u|r|s|x|res|status)\.(message|email_error|error|copyError)\s*}/.test(line)) bad.push(`${dir}/${f}:${i + 1} ${line.trim()}`)
        })
      }
    }
    expect(bad).toEqual([])
  })
})
