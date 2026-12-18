import { invitePage, isInvitePath } from './page'
import { DurableObject } from 'cloudflare:workers'
import { Relay, type Bind, type Req } from './core'

interface Env {
  CLINIC: DurableObjectNamespace<Clinic>
  FILES: DurableObjectNamespace<Files>
  /** Set with `wrangler secret put SETUP_KEY`: without it nobody can create a clinic on this service. */
  SETUP_KEY?: string
}

/** The app says "ping" every minute: after this long without one, the laptop is gone (lid closed, power cut). */
const SILENT_MS = 150_000
const lastPing = (ws: WebSocket): number => (ws.deserializeAttachment() as { at?: number } | null)?.at ?? 0

/** One clinic = one object with its own small database. */
export class Clinic extends DurableObject<Env> {
  private relay: Relay

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const sql = ctx.storage.sql
    let rows = 0
    const shard = (n: number): DurableObjectStub<Files> => env.FILES.get(env.FILES.idFromName(`${ctx.id.toString()}-${n}`))
    this.relay = new Relay(
      {
        all: (q: string, ...b: Bind[]) => {
          const c = sql.exec(q, ...b)
          const r = c.toArray() as Record<string, unknown>[]
          rows += c.rowsWritten
          return r
        },
        tx: (fn) => ctx.storage.transactionSync(fn)
      },
      (except, what = 'new') => {
        for (const ws of ctx.getWebSockets()) {
          if (except && ctx.getTags(ws).includes(except)) continue
          try {
            ws.send(what)
          } catch {
            /* closing */
          }
        }
      },
      {
        put: async (n, key, body) => {
          rows++
          await shard(n).put(key, body)
        },
        get: (n, key) => shard(n).read(key),
        del: async (n, keys) => {
          rows += keys.length
          await shard(n).del(keys)
        }
      },
      () => {
        const n = rows
        rows = 0
        return n
      },
      Date.now,
      () => new Set(ctx.getWebSockets().filter((ws) => ws.readyState === 1 && lastPing(ws) > Date.now() - SILENT_MS).map((ws) => ctx.getTags(ws)[0]))
    )
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^\/c\/[0-9a-f]{32}/, '')
    const req: Req = {
      method: request.method,
      path,
      query: url.searchParams,
      headers: (n) => request.headers.get(n),
      body: new Uint8Array(await request.arrayBuffer())
    }
    if (path === '/live' && request.headers.get('upgrade') === 'websocket') {
      const h: Record<string, string | null> = { 'x-device': url.searchParams.get('d'), 'x-time': url.searchParams.get('t'), 'x-sig': url.searchParams.get('s') }
      const me = await this.relay.who({ ...req, query: new URLSearchParams(), headers: (n) => h[n] ?? null })
      if (!me || me.blocked || me.pending) return new Response('no', { status: 401 })
      const [client, server] = Object.values(new WebSocketPair())
      this.ctx.acceptWebSocket(server, [me.id])
      server.serializeAttachment({ at: Date.now() })
      return new Response(null, { status: 101, webSocket: client })
    }
    const r = await this.relay.handle(req)
    // A laptop that was just blocked must not keep listening.
    if (path === '/block' && r.status === 200) {
      const id = String((JSON.parse(new TextDecoder().decode(req.body)) as { id?: string }).id ?? '')
      for (const ws of this.ctx.getWebSockets(id)) ws.close(4003, 'blocked')
    }
    return r.bytes ? new Response(r.bytes as unknown as BodyInit, { status: r.status }) : Response.json(r.json ?? {}, { status: r.status })
  }

  webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): void {
    if (typeof msg !== 'string') return
    if (msg === 'ping') {
      // Kept with the line itself, not in the database: no daily writes.
      ws.serializeAttachment({ at: Date.now() })
      ws.send('pong')
    } else if (msg.startsWith('me:')) this.relay.note(this.ctx.getTags(ws)[0], msg.slice(3))
    else if (msg.startsWith('push:')) {
      // A change sent on the open line (apps from 1.7): stored like POST /push, answered on the same line.
      let p: { id?: unknown; body?: unknown }
      try {
        p = JSON.parse(msg.slice(5)) as typeof p
      } catch {
        return
      }
      const id = String(p.id ?? '')
      let r: { seq?: number; error?: string }
      try {
        r = typeof p.body === 'string' ? this.relay.livePush(this.ctx.getTags(ws)[0], id, Uint8Array.from(atob(p.body), (c) => c.charCodeAt(0))) : { error: 'bad_push' }
      } catch {
        r = { error: 'bad_push' }
      }
      try {
        ws.send('pushed:' + JSON.stringify({ id, ...r }))
      } catch {
        /* closing: the laptop sends it the normal way */
      }
    }
  }
  webSocketClose(ws: WebSocket): void {
    try {
      ws.close()
    } catch {
      /* already closed */
    }
    this.gone(ws)
  }
  webSocketError(ws: WebSocket): void {
    this.gone(ws)
  }
  private gone(ws: WebSocket): void {
    const id = this.ctx.getTags(ws)[0]
    // It may already be back on another line.
    if (!this.ctx.getWebSockets(id).some((x) => x !== ws && x.readyState === 1)) this.relay.left(id)
  }
}

/** Parts of photos and snapshots, already encrypted. Several of these share the space of one clinic. */
export class Files extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS parts(key TEXT PRIMARY KEY, body BLOB NOT NULL) WITHOUT ROWID')
  }
  async put(key: string, body: Uint8Array): Promise<void> {
    this.ctx.storage.sql.exec('INSERT INTO parts(key, body) VALUES (?, ?)', key, body.slice().buffer)
  }
  async read(key: string): Promise<Uint8Array | null> {
    const r = this.ctx.storage.sql.exec('SELECT body FROM parts WHERE key = ?', key).toArray()[0] as { body: ArrayBuffer } | undefined
    return r ? new Uint8Array(r.body) : null
  }
  async del(keys: string[]): Promise<void> {
    for (const k of keys) this.ctx.storage.sql.exec('DELETE FROM parts WHERE key = ?', k)
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const m = /^\/c\/([0-9a-f]{32})\//.exec(url.pathname)
    if (!m) return request.method === 'GET' && isInvitePath(url.pathname) ? invitePage() : new Response('Clinic sync', { status: 404 })
    if (url.pathname.endsWith('/create') && (!env.SETUP_KEY || request.headers.get('x-setup') !== env.SETUP_KEY)) {
      return Response.json({ error: 'setup_key' }, { status: 403 })
    }
    return env.CLINIC.get(env.CLINIC.idFromName(m[1])).fetch(request)
  }
}
