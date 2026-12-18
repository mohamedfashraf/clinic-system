/*
 * The iOS engine bundle (ios/build/engine.js) on this PC: an empty JavaScript sandbox (like iOS's JavaScriptCore) with the
 * native functions of the Swift app faked by Node. Used by harness.mjs (checks) and preview.mjs (screens in a browser).
 * This file is also the contract the Swift natives (ios/app/Sources/ClinicManager/*Natives.swift) follow.
 */
import vm from 'vm'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import zlib from 'zlib'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '../../windows/package.json'))
const Database = require('better-sqlite3-multiple-ciphers')

/** Start an engine on an empty data folder (or, with reuse, on the data left there by an earlier run: the test lab). */
export function startEngine(dataDir, opts = {}) {
  const DATA = path.resolve(dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ios-harness-')))
  fs.mkdirSync(DATA, { recursive: true })
  if (!opts.reuse && fs.readdirSync(DATA).length) throw new Error('Pass an EMPTY data folder: ' + DATA)
  const P = {
    userData: path.join(DATA, 'Library/Application Support/Clinic Manager'),
    documents: path.join(DATA, 'Documents'),
    tmp: path.join(DATA, 'tmp'),
    home: DATA,
    app: path.join(DATA, 'App/Web/engine'),
    exports: path.join(DATA, 'tmp/exports')
  }
  for (const d of Object.values(P)) fs.mkdirSync(d, { recursive: true })
  fs.cpSync(path.join(here, '../../windows/resources/fonts'), path.join(P.app, 'resources/fonts'), { recursive: true })

  let ctx
  const U8 = (b) => {
    const C = vm.runInContext('Uint8Array', ctx)
    const u = new C(b.length)
    u.set(b)
    return u
  }
  const B = (u) => Buffer.from(u.buffer, u.byteOffset, u.byteLength)
  const host = () => ctx.__cmHost
  const fail = (code, msg) => Object.assign(new Error(msg ?? code), { code })
  const call = (fn) => {
    try {
      return fn()
    } catch (e) {
      throw Object.assign(new Error(e.message), { code: e.code ?? 'EIO' })
    }
  }
  /** Face ID, faked: `yes` is what the person answers. */
  const bio = {
    kind: 'face', yes: true, items: new Map(), asked: [],
    ask: async (reason) => {
      bio.asked.push(reason)
      if (!bio.yes) throw fail('BIO_CANCEL')
    }
  }
  const answer = (id, p) =>
    p.then(
      (v) => host().done(id, null, v),
      (e) => host().done(id, `${e.code ?? 'ERR'}|${e.message}`, null)
    )

  // ---------- sqlite: what the Swift side must do ----------
  const dbs = new Map()
  const stmts = new Map()
  let handles = 1
  const cache = new Map() // `${db}\u0000${sql}` -> stmt id (Swift keeps one prepared statement per text)
  const toJson = (v) => {
    let blob = false
    const s = JSON.stringify(v, (k, x) => {
      if (x && x.type === 'Buffer' && Array.isArray(x.data)) {
        blob = true
        return '\u0000b64:' + Buffer.from(x.data).toString('base64')
      }
      return x
    })
    return (blob ? 'B' : 'J') + (s ?? 'null')
  }
  const sqlErr = (e) => fail(e.code ?? 'SQLITE_ERROR', e.message)

  const native = {
    log: (level, text) => (level === 'error' || level === 'warn' ? console.error : console.log)(`[engine ${level}]`, text),
    paths: () => ({ ...P }),
    device: () => ({ name: 'Harness iPad', model: 'iPad', system: '17.0', memory: os.totalmem(), uptime: os.uptime(), cpus: 6 }),
    setTimer: (id, ms) => {
      timers.set(id, setTimeout(() => {
        timers.delete(id)
        host().fire(id)
      }, ms))
    },
    clearTimer: (id) => {
      clearTimeout(timers.get(id))
      timers.delete(id)
    },
    emit: (event, json) => {
      events.push([event, JSON.parse(json)])
      emitHook(event, json)
    },

    exists: (p) => fs.existsSync(p),
    read: (p) => U8(call(() => fs.readFileSync(p))),
    write: (p, d, append) => call(() => (append ? fs.appendFileSync : fs.writeFileSync)(p, B(d))),
    mkdir: (p, r) => call(() => fs.mkdirSync(p, { recursive: r })),
    readdir: (p) => call(() => fs.readdirSync(p)),
    stat: (p) => {
      const s = call(() => fs.statSync(p))
      return { size: s.size, mtimeMs: s.mtimeMs, birthtimeMs: s.birthtimeMs, dir: s.isDirectory(), file: s.isFile() }
    },
    unlink: (p) => call(() => fs.unlinkSync(p)),
    rename: (a, b) => call(() => fs.renameSync(a, b)),
    copy: (a, b) => call(() => fs.copyFileSync(a, b)),
    rm: (p, r, f) => call(() => fs.rmSync(p, { recursive: r, force: f })),
    open: (p, flags) => call(() => fs.openSync(p, flags)),
    readFd: (fd, len, pos) => {
      const b = Buffer.alloc(len)
      const n = call(() => fs.readSync(fd, b, 0, len, pos < 0 ? null : pos))
      return U8(b.subarray(0, n))
    },
    writeFd: (fd, d, pos) => call(() => fs.writeSync(fd, B(d), 0, d.byteLength, pos < 0 ? null : pos)),
    closeFd: (fd) => call(() => fs.closeSync(fd)),
    fsyncFd: (fd) => call(() => fs.fsyncSync(fd)),

    randomBytes: (n) => U8(crypto.randomBytes(n)),
    sha256: (d) => U8(crypto.createHash('sha256').update(B(d)).digest()),
    gcmSeal: (k, iv, p, aad) => {
      const c = crypto.createCipheriv('aes-256-gcm', B(k), B(iv))
      if (aad) c.setAAD(B(aad))
      const body = Buffer.concat([c.update(B(p)), c.final()])
      return U8(Buffer.concat([body, c.getAuthTag()]))
    },
    gcmOpen: (k, iv, d, tag, aad) => {
      try {
        const c = crypto.createDecipheriv('aes-256-gcm', B(k), B(iv))
        if (aad) c.setAAD(B(aad))
        c.setAuthTag(B(tag))
        return U8(Buffer.concat([c.update(B(d)), c.final()]))
      } catch {
        throw fail('ERR_CRYPTO', 'Unsupported state or unable to authenticate data')
      }
    },
    scrypt: (pw, salt, N, r, p, len, id) =>
      answer(id, new Promise((res, rej) => crypto.scrypt(B(pw), B(salt), len, { N, r, p, maxmem: 256 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(U8(k)))))),
    hkdf: (ikm, salt, info, len) => U8(Buffer.from(crypto.hkdfSync('sha256', B(ikm), B(salt), B(info), len))),
    edPublic: (priv) => U8(crypto.createPublicKey(crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), B(priv)]), format: 'der', type: 'pkcs8' })).export({ type: 'spki', format: 'der' }).subarray(-32)),
    edSign: (priv, d) => U8(crypto.sign(null, B(d), crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), B(priv)]), format: 'der', type: 'pkcs8' }))),
    edVerify: (pub, d, sig) => {
      try {
        return crypto.verify(null, B(d), crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), B(pub)]), format: 'der', type: 'spki' }), B(sig))
      } catch {
        return false
      }
    },
    xPublic: (priv) => U8(crypto.createPublicKey(crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), B(priv)]), format: 'der', type: 'pkcs8' })).export({ type: 'spki', format: 'der' }).subarray(-32)),
    xShared: (priv, pub) =>
      U8(crypto.diffieHellman({
        privateKey: crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), B(priv)]), format: 'der', type: 'pkcs8' }),
        publicKey: crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), B(pub)]), format: 'der', type: 'spki' })
      })),
    rsaOaepSha256: (spki, d) => U8(crypto.publicEncrypt({ key: B(spki), format: 'der', type: 'spki', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, B(d))),
    gzip: (d) => U8(zlib.gzipSync(B(d))),
    gunzip: (d, max) => U8(call(() => zlib.gunzipSync(B(d), { maxOutputLength: max }))),

    dbOpen: (file, readonly, mustExist) => {
      try {
        const db = new Database(file, { readonly, fileMustExist: mustExist })
        dbs.set(handles, db)
        return handles++
      } catch (e) {
        throw sqlErr(e)
      }
    },
    dbClose: (h) => {
      for (const [k, id] of cache) if (k.startsWith(h + '\u0000')) (cache.delete(k), stmts.delete(id))
      dbs.get(h)?.close()
      dbs.delete(h)
    },
    dbExec: (h, sql) => {
      try {
        dbs.get(h).exec(sql)
      } catch (e) {
        throw sqlErr(e)
      }
    },
    dbPrepare: (h, sql) => {
      const key = h + '\u0000' + sql
      let id = cache.get(key)
      if (!id) {
        try {
          stmts.set(handles, dbs.get(h).prepare(sql))
        } catch (e) {
          throw sqlErr(e)
        }
        id = handles++
        cache.set(key, id)
      }
      return { id, reader: stmts.get(id).reader }
    },
    dbRun: (id, params) => {
      try {
        const r = stmts.get(id).run(...args(params))
        return { changes: r.changes, lastInsertRowid: Number(r.lastInsertRowid) }
      } catch (e) {
        throw sqlErr(e)
      }
    },
    dbQuery: (id, params, mode, shape) => {
      const st = stmts.get(id)
      try {
        st.raw(shape !== 0)
        const rows = mode === 1 ? [st.get(...args(params))].filter((x) => x !== undefined) : st.all(...args(params))
        const shaped = shape === 2 ? rows.map((r) => r[0]) : rows
        return toJson(mode === 1 ? (shaped.length ? shaped[0] : null) : shaped)
      } catch (e) {
        throw sqlErr(e)
      } finally {
        st.raw(false)
      }
    },
    dbFunction: (h, name, fn, nargs, deterministic) => dbs.get(h).function(name, { deterministic, varargs: nargs < 0 }, (...a) => fn(...a.map((x) => (Buffer.isBuffer(x) ? U8(x) : x)))),
    dbAutocommit: (h) => !dbs.get(h).inTransaction,

    fetch: (id, method, url, headers, body, timeout) =>
      answer(id, opts.fetch?.(method, url) ?? fetch(url, { method, headers, body: body ? B(body) : undefined, signal: AbortSignal.timeout(timeout) }).then(async (r) => ({
        status: r.status,
        headers: Object.fromEntries(r.headers),
        body: U8(Buffer.from(await r.arrayBuffer()))
      }))),
    wsOpen: (id, url) => {
      const s = new WebSocket(url)
      sockets.set(id, s)
      s.onopen = () => host().ws(id, 'open')
      s.onmessage = (e) => host().ws(id, 'message', String(e.data))
      s.onerror = () => host().ws(id, 'error')
      s.onclose = () => (sockets.delete(id), host().ws(id, 'close'))
    },
    wsSend: (id, t) => sockets.get(id)?.send(t),
    wsClose: (id) => sockets.get(id)?.close(),

    pickFiles: (json, id) => answer(id, Promise.resolve(opts.pick ? opts.pick(JSON.parse(json)) : pickNext.splice(0))),
    shareFile: (p) => shared.push(p),
    previewFile: (p, id) => (previewed.push(p), answer(id, Promise.resolve(true))),
    openURL: (u, id) => (opened.push(u), answer(id, Promise.resolve(opts.canOpen ? opts.canOpen(u) : true))),
    clipboardText: () => clipboard,
    htmlToPdf: (html, size, id) => answer(id, Promise.resolve(U8(Buffer.from(`%PDF-1.4\n% ${size} harness\n${'x'.repeat(2000)}\n%%EOF`)))),
    printHtml: (html, size, id) => (printed.push(html.length), answer(id, Promise.resolve(true))),
    reload: () => console.log('[reload]'),

    bioKind: () => bio.kind,
    bioSave: (name, secret, reason, id) => void answer(id, bio.ask(reason).then(() => (bio.items.set(name, secret), true))),
    bioLoad: (name, reason, id) => void answer(id, bio.items.has(name) ? bio.ask(reason).then(() => bio.items.get(name)) : Promise.reject(fail('BIO_LOST'))),
    bioDelete: (name) => void bio.items.delete(name)
  }
  const args = (p) => (Array.isArray(p) ? p.map((x) => (x instanceof Object && ArrayBuffer.isView(x) ? B(x) : x)) : [Object.fromEntries(Object.entries(p).map(([k, x]) => [k, x instanceof Object && ArrayBuffer.isView(x) ? B(x) : x]))])
  const timers = new Map()
  const sockets = new Map()
  const events = []
  const shared = []
  const previewed = []
  const opened = []
  const printed = []
  const pickNext = []
  let clipboard = ''
  let emitHook = () => {}

  ctx = vm.createContext({ __native: native })
  vm.runInContext(fs.readFileSync(path.join(here, '../build/engine.js'), 'utf8'), ctx, { filename: 'engine.js' })
  ctx.__cm.start()

  const api = async (channel, payload) => JSON.parse(await ctx.__cm.invoke(channel, payload === undefined ? '' : JSON.stringify(payload)))


  return { api, DATA, P, events, shared, bio, previewed, opened, printed, pickNext, setClipboard: (t) => (clipboard = t), onEmit: (fn) => (emitHook = fn), stop: () => { for (const t of timers.values()) clearTimeout(t); for (const s of sockets.values()) s.close() } }
}
