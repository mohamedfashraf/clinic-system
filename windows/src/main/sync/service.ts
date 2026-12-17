import { app } from 'electron'
import { isDevAccess } from '@shared/access'
import { isNewer } from '@shared/version'
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { homedir, hostname, tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'
import type { SyncOverview, SyncStatus } from '@shared/types'
import { migrate, openEncrypted, type DB } from '../db'
import { AppError, assert } from '../errors'
import { broadcastChange, onChange } from '../ipc'
import { loadKeystore, saveKeystore } from '../keystore'
import { dataDir, dbPath, keystorePath, photosDir } from '../paths'
import { clearSession, currentUser, getDb, getMasterKey, hasOpenDb, setUser } from '../session'
import { parseAccess } from '../access'
import * as backup from '../services/backup'
import { getSettings, saveSettings } from '../services/settings'
import { roster, waits, getState, setState, signed, SyncClient, SyncError, type Http, type Identity } from './client'
import { applyKeep, createClinic, inviteLink, joinClinic, keepOf, loadIdentity, readSetup, saveIdentity, type Keep } from './join'
import { syncOn, waiting } from './log'
import { quietly } from './clock'

/*
 * Runs the sync while someone is logged in: after every change, when the service says there is something new, and every
 * half minute. Without internet it just tries again; the app never waits for it.
 */

const identityFile = (): string => join(dataDir(), 'sync.json')
const http: Http = async (method, url, headers, body) => {
  const r = await fetch(url, { method, headers, body: body as unknown as BodyInit | undefined, signal: AbortSignal.timeout(60_000) })
  return { status: r.status, body: Buffer.from(await r.arrayBuffer()) }
}

let client: SyncClient | null = null
let db: DB | null = null
let me: Identity | null = null
let state: SyncStatus['state'] = 'off'
let reason: string | null = null
let last: string | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let running = false
let again = false
let fails = 0
let ws: WebSocket | null = null
let hooked = false

/** The owner's setup code, if it is on this PC. It never leaves the main process; the screen only learns that it is there. */
function savedSetup(): string | null {
  const test = process.env['CLINIC_DATA_DIR']
  try {
    const s = readFileSync(test ? join(test, 'sync-setup.txt') : join(homedir(), 'ClinicManager-Sync', 'sync-setup.txt'), 'utf8').trim()
    readSetup(s)
    return s
  } catch {
    return null
  }
}

const tmp = (): string => join(tmpdir(), `cm-sync-${randomUUID()}.db`)
const alive = (): boolean => !!client && hasOpenDb() && getDb() === db

function set(s: SyncStatus['state'], why: string | null = null): void {
  if (state === s && reason === why) return
  state = s
  reason = why
  broadcastChange('sync:state')
}

/** After login. Does nothing when sync is off. */
export function startSync(): void {
  stopSync()
  if (!hasOpenDb()) return
  db = getDb()
  if (!syncOn(db)) return set('off')
  const mk = getMasterKey()
  me = loadIdentity(identityFile(), mk)
  const d = db.prepare('SELECT no FROM device').get() as { no: number }
  if (!me || me.no !== d.no) {
    // A backup restored on another PC: it has the data, but it is not one of the laptops.
    quietly(db, () => db!.transaction(() => {
      db!.prepare('UPDATE device SET sync = 0').run()
      db!.prepare('DELETE FROM sync_out').run()
    })())
    me = null
    return set('off', 'detached')
  }
  const key = Buffer.from(mk)
  client = new SyncClient({
    db,
    me,
    http,
    photosDir: photosDir(),
    loadKeystore: () => loadKeystore(),
    saveKeystore: (k) => saveKeystore(k),
    changed: (tables) => {
      if (tables.has('users')) refreshUser()
      broadcastChange('sync:changed')
    },
    replace: (file) => replaceDatabase(file, key),
    tmpFile: tmp
  })
  // Just joined: the passwords here came from the others, there is nothing to send.
  if (getState(db, 'fresh')) {
    client.markLoginsSent()
    db.prepare("DELETE FROM sync_state WHERE k = 'fresh'").run()
  }
  if (!hooked) {
    hooked = true
    onChange((channel) => {
      if (!channel.startsWith('sync:')) kick(400)
    })
  }
  set('connecting')
  kick(0)
}

export function stopSync(): void {
  client = null
  db = null
  me = null
  if (timer) clearTimeout(timer)
  timer = null
  closeLive()
  fails = 0
  last = null
  set('off')
}

/** Run soon (several changes in a row cause one run). */
export function kick(ms: number): void {
  if (!client) return
  if (running) {
    again = true
    return
  }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void run(), ms)
}

async function run(): Promise<void> {
  if (!alive() || running) return
  running = true
  again = false
  const c = client!
  try {
    if (getState(db!, 'publish')) {
      await c.publishRestore()
      db!.prepare("DELETE FROM sync_state WHERE k = 'publish'").run()
    }
    await c.run()
    if (c !== client) return
    fails = 0
    last = new Date().toISOString()
    if (c.skewWarned) set('problem', 'clock')
    else if (c.damaged) set('problem', 'damaged')
    else set('online')
    openLive()
  } catch (e) {
    if (c !== client) return
    if (e instanceof SyncError) {
      if (e.code === 'restarting') return
      // The service answered: it is not a matter of internet.
      set('problem', e.code)
    } else set('offline')
    fails++
    if (!(e instanceof SyncError)) closeLive()
    else console.error('sync', e.code)
  } finally {
    running = false
    if (c === client && alive()) {
      const wait = again ? 200 : state === 'online' ? (ws?.readyState === 1 ? 120_000 : 30_000) : Math.min(5_000 * 2 ** Math.min(fails, 3), 30_000)
      timer = setTimeout(() => void run(), wait)
    }
  }
}

// ---------- live line: the service says "new", so changes arrive in about a second ----------

function openLive(): void {
  if (ws || !me || !client) return
  try {
    const now = Date.now() + client.offset
    const s = signed(me, 'GET', '/live', {}, Buffer.alloc(0), now)
    const q = new URLSearchParams({ d: s.headers['x-device'], t: s.headers['x-time'], s: s.headers['x-sig'] })
    const sock = new WebSocket(s.url.replace(/^http/, 'ws') + '?' + q.toString())
    ws = sock
    let ping: ReturnType<typeof setInterval> | null = null
    sock.onopen = () => {
      say()
      // Also notices a connection that died silently (laptop lid, Wi-Fi change).
      let heard = Date.now()
      sock.addEventListener('message', () => (heard = Date.now()))
      ping = setInterval(() => {
        if (Date.now() - heard > 150_000) {
          if (ws === sock) ws = null
          if (ping) clearInterval(ping)
          sock.close()
          kick(0)
        } else if (sock.readyState === 1) sock.send('ping')
      }, 60_000)
    }
    sock.onmessage = (e) => {
      if (e.data === 'new') kick(50)
      if (e.data === 'who') broadcastChange('sync:who')
    }
    sock.onclose = () => {
      if (ping) clearInterval(ping)
      if (ws !== sock) return
      ws = null
      kick(1_000)
    }
    sock.onerror = () => {}
  } catch {
    ws = null
  }
}

/** Tell the others who is logged in here (encrypted). */
function say(): void {
  const u = currentUser()
  if (!u || !alive() || ws?.readyState !== 1) return
  ws.send('me:' + client!.hereNote(u.id, app.getVersion()))
}

function closeLive(): void {
  const s = ws
  ws = null
  try {
    s?.close()
  } catch {
    /* already closed */
  }
}

// ---------- what others see ----------

export function syncStatus(): SyncStatus {
  const d = hasOpenDb() ? (getDb().prepare('SELECT no, letter, sync FROM device').get() as { no: number; letter: string; sync: number }) : null
  return {
    on: !!client,
    state,
    reason,
    last,
    waiting: alive() ? waiting(db!) : 0,
    letter: d?.letter ?? '',
    name: me?.name ?? null,
    url: me?.url ?? null,
    laptops: alive() ? roster(db!).filter((x) => !x.blocked && !x.pending).length : 0,
    missingPhotos: alive() ? client!.missingPhotos() : 0,
    hostname: hostname(),
    ready: !client && currentUser()?.role === 'admin' && !!savedSetup()
  }
}

/** This user was changed on another laptop: the new rights count at once, and a disabled one is logged out. */
function refreshUser(): void {
  const u = currentUser()
  if (!u || !alive()) return
  const row = db!.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as { username: string; display_name: string; role: 'admin' | 'staff'; access: string | null; stock: number; active: number } | undefined
  if (!row || !row.active) {
    stopSync()
    clearSession()
  } else setUser({ id: u.id, username: row.username, displayName: row.display_name, role: row.role, access: parseAccess(row.role, row.access), ...(isDevAccess(row.role, row.access) && { dev: true }), ...(row.stock && { stock: row.stock }) })
  broadcastChange('session:changed')
}

function need(): SyncClient {
  assert(alive(), 'sync_off')
  return client!
}

/** Turn technical reasons into errors the screen can explain. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof AppError) throw e
    if (e instanceof SyncError) throw new AppError('sync_' + e.code)
    if (e instanceof TypeError && /Invalid URL/i.test(e.message)) throw new AppError('sync_bad_address')
    // fetch: no connection, timeout, name not found. Decrypting: not the right code.
    if (/auth|decrypt|authenticate/i.test((e as Error).message)) throw new AppError('sync_bad_ask')
    throw new AppError('sync_offline')
  }
}

export async function enable(o: { code?: string; name: string }): Promise<void> {
  assert(!client, 'sync_already_on')
  const code = String(o.code ?? '').trim() || savedSetup()
  assert(code, 'sync_bad_setup')
  const setup = await guard(async () => readSetup(code!))
  const d = getDb()
  const mk = getMasterKey()
  // Everything is recorded from now on, so the starting point must be safe first.
  backup.snapshot(d, mk, getSettings(d).backupDir, 'presync', keystorePath())
  const id = await guard(() => createClinic(d, http, { ...setup, name: o.name }))
  saveIdentity(identityFile(), id, mk)
  startSync()
  client!.markLoginsSent()
}

/** An invitation for one person, ready to send. */
export async function invite(user: number, shared: boolean): Promise<{ link: string; until: string }> {
  const c = need()
  const u = getDb().prepare('SELECT display_name, active FROM users WHERE id = ?').get(user) as { display_name: string; active: number } | undefined
  assert(u?.active, 'user_not_found')
  const r = await guard(() => c.invite(user, shared, u!.display_name))
  broadcastChange('sync:who')
  return { link: inviteLink(me!, r.secret), until: new Date(r.exp).toISOString() }
}
/** New password or disabled: an unused invitation with the old one must not work. Offline: closed at the next sync if disabled. */
export function cancelInvites(user: number): void {
  if (alive()) void client!.cancelInvites(user).then(() => broadcastChange('sync:who')).catch(() => {})
}
export const setUsers = (id: string, users: number[] | null): Promise<void> => {
  assert(!users || users.length > 0, 'sync_no_users')
  // Nobody may lock themselves out of the PC they sit at.
  assert(id !== me?.id || !users || users.includes(currentUser()!.id), 'own_access')
  return guard(() => need().setUsers(id, users))
}
/** This laptop has no real recovery code (only some people may log in on it). */
export const limited = (): boolean => alive() && !!roster(db!).find((d) => d.id === me!.id)?.users

/** The newest version of the app another laptop/iPad of the clinic runs, if it is newer than this one (to remind this one
 *  to update). Read from the notes the devices already leave on the relay: no new message, works with older apps. */
export async function newer(): Promise<{ version: string; name: string } | null> {
  if (!alive()) return null
  const c = client!
  const s = await c.status().catch(() => null)
  if (!s) return null
  let best: { version: string; name: string } | null = null
  for (const d of roster(db!)) {
    if (d.blocked || d.pending || d.id === me!.id) continue
    const v = c.readNote(d.id, s.devices.find((y) => y.id === d.id)?.note ?? null)?.version
    if (v && isNewer(v, best?.version ?? app.getVersion())) best = { version: v, name: d.name }
  }
  return best
}

export async function devices(): Promise<SyncOverview> {
  const c = need()
  const known = roster(db!)
  const s = await c.status().catch(() => null)
  const name = (id: number | null): string | null =>
    id === null ? null : ((db!.prepare('SELECT display_name FROM users WHERE id = ?').get(id) as { display_name: string } | undefined)?.display_name ?? null)
  return {
    // Invitations nobody used in time are not shown.
    rows: known.filter((d) => !d.pending || waits(d)).map((d) => {
      const x = s?.devices.find((y) => y.id === d.id)
      const mine = d.id === me!.id
      const note = mine ? { user: currentUser()?.id ?? null, version: app.getVersion() } : c.readNote(d.id, x?.note ?? null)
      return { pending: d.pending ? new Date(d.exp!).toISOString() : null, id: d.id, letter: d.letter, name: d.name, blocked: d.blocked, me: mine, connected: !!s && !d.blocked && (mine || !!x?.connected), user: note?.user ?? null, userName: name(note?.user ?? null), version: note?.version ?? null, users: d.users ?? null, seen: x?.seen ? new Date(x.seen).toISOString() : null, behind: x && s ? Math.max(0, s.top - x.ack) : 0 }
    }),
    used: s?.used ?? 0,
    limit: s?.limit ?? 0,
    today: s?.today ?? { requests: 0, rows: 0 },
    perDay: s?.perDay ?? { requests: 0, rows: 0 },
    online: !!s
  }
}

export async function rename(id: string, name: string): Promise<void> {
  const n = name.trim().slice(0, 40)
  assert(n, 'name_required')
  await guard(() => need().rename(id, n))
  if (id === me!.id) {
    me = { ...me!, name: n }
    saveIdentity(identityFile(), me, getMasterKey())
  }
}

export const block = (id: string): Promise<void> => guard(() => need().block(id))

/** Leave: this laptop keeps its data and works alone. */
export function leave(): void {
  const d = getDb()
  stopSync()
  quietly(d, () => d.transaction(() => {
    d.prepare('UPDATE device SET sync = 0').run()
    d.prepare('DELETE FROM sync_out').run()
    d.prepare("DELETE FROM sync_state WHERE k IN ('roster', 'epochs', 'cursor', 'gen', 'publish') OR k LIKE 'up:%' OR k LIKE 'login:%'").run()
  })())
  rmSync(identityFile(), { force: true })
}

let joining = false
/** With an invitation and the person's password. */
export async function joinHere(o: { invite: string; password: string }): Promise<{ clinicName: string; username: string }> {
  assert(!joining, 'sync_already_on')
  joining = true
  try {
    const j = await guard(() => joinClinic(http, { ...o, name: hostname(), dbFile: dbPath() }))
    const x = openEncrypted(dbPath(), j.mk)
    // Folders, printers and backups of the other laptop mean nothing here.
    backup.fixFolders(x, true)
    const clinicName = getSettings(x).clinicName
    saveSettings(x, { printer: '', printSilent: false, backupCopyDir: '' })
    setState(x, 'fresh', '1')
    x.close()
    saveIdentity(identityFile(), j.me, j.mk)
    j.mk.fill(0)
    // Last: until this file exists the app still counts as not set up, and joining can be repeated.
    saveKeystore(j.keystore)
    return { clinicName, username: j.username }
  } finally {
    joining = false
  }
}

// ---------- restoring a backup while sync is on ----------

/** Before this laptop's database is replaced by a backup: what it has to keep. Null when sync is off. */
export function beforeRestore(): { keep: Keep; me: Identity } | null {
  if (!alive() || !me) return null
  return { keep: keepOf(db!), me }
}

/** After: the restored data is this laptop's, and goes to all the others at the next login. */
export function afterRestore(file: string, mk: Buffer, was: { keep: Keep; me: Identity } | null): void {
  if (!was) return
  const x = openEncrypted(file, mk)
  try {
    migrate(x)
    applyKeep(x, was.me, was.keep)
    setState(x, 'publish', '1')
  } finally {
    x.close()
  }
}

/** Another laptop restored a backup for everyone: a safety copy of what is here, then the restored data. */
function replaceDatabase(file: Buffer, mk: Buffer): void {
  const d = getDb()
  const s = getSettings(d)
  const keep = keepOf(d)
  const who = me!
  const own = Object.fromEntries(
    (d.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).filter((r) => OWN.includes(r.key)).map((r) => [r.key, r.value])
  )
  const f = tmp()
  writeFileSync(f, file)
  const x = openEncrypted(f, mk)
  try {
    migrate(x)
    if (x.pragma('quick_check', { simple: true }) !== 'ok') throw new SyncError('bad_copy')
    applyKeep(x, who, keep)
    for (const [k, v] of Object.entries(own)) x.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v)
  } finally {
    x.close()
  }
  backup.snapshot(d, mk, s.backupDir, 'prerestore', keystorePath())
  stopSync()
  clearSession()
  backup.clearSidecars(dbPath())
  copyFileSync(f, dbPath())
  rmSync(f, { force: true })
  broadcastChange('session:changed')
  setTimeout(() => {
    app.relaunch()
    app.exit(0)
  }, 1500)
}
const OWN = ['receiptsDir', 'backupDir', 'backupCopyDir', 'lastAutoBackup', 'lastBackupCopy', 'printer', 'printSilent']
