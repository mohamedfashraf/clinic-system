import { DurableObject } from 'cloudflare:workers'
import { Relay, type Bind, type Req } from './core'

interface Env {
  CLINIC: DurableObjectNamespace<Clinic>
  CODES: DurableObjectNamespace<Codes>
  /** Set with `wrangler secret put SETUP_KEY`: without it nobody can create a clinic on this service. */
  SETUP_KEY?: string
}

/** One clinic = one object with its own small database. */
export class Clinic extends DurableObject<Env> {
  private relay: Relay

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const sql = ctx.storage.sql
    this.relay = new Relay(
      {
        all: (q: string, ...b: Bind[]) => sql.exec(q, ...b).toArray() as Record<string, unknown>[],
        tx: (fn) => ctx.storage.transactionSync(fn)
      },
      (except) => {
        for (const ws of ctx.getWebSockets()) if (!except || !ctx.getTags(ws).includes(except)) ws.send('new')
      }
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
      if (!me || me.blocked) return new Response('no', { status: 401 })
      const [client, server] = Object.values(new WebSocketPair())
      this.ctx.acceptWebSocket(server, [me.id])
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
    if (msg === 'ping') ws.send('pong')
  }
  webSocketClose(ws: WebSocket): void {
    try {
      ws.close()
    } catch {
      /* already closed */
    }
  }
}

/** Which clinic a join code belongs to, so a new laptop only needs this service's address and the code. */
export class Codes extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const code = new URL(request.url).searchParams.get('code') ?? ''
    if (request.method === 'PUT') {
      const all = await this.ctx.storage.list<{ clinic: string; until: number }>()
      for (const [k, v] of all) if (v.until < Date.now()) await this.ctx.storage.delete(k)
      await this.ctx.storage.put(code, { clinic: await request.text(), until: Date.now() + 15 * 60_000 })
      return new Response('ok')
    }
    const v = await this.ctx.storage.get<{ clinic: string; until: number }>(code)
    return v && v.until > Date.now() ? Response.json({ clinic: v.clinic }) : Response.json({ error: 'wrong_code' }, { status: 404 })
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const codes = (): DurableObjectStub<Codes> => env.CODES.get(env.CODES.idFromName('codes'))
    if (url.pathname === '/find' && /^[0-9a-f]{64}$/.test(url.searchParams.get('code') ?? '')) return codes().fetch(request)
    const m = /^\/c\/([0-9a-f]{32})\//.exec(url.pathname)
    if (!m) return new Response('Clinic sync', { status: 404 })
    if (url.pathname.endsWith('/create') && (!env.SETUP_KEY || request.headers.get('x-setup') !== env.SETUP_KEY)) {
      return Response.json({ error: 'setup_key' }, { status: 403 })
    }
    const res = await env.CLINIC.get(env.CLINIC.idFromName(m[1])).fetch(request)
    if (url.pathname.endsWith('/offer') && res.status === 200 && request.method === 'POST') {
      await codes().fetch('https://x/?code=' + (url.searchParams.get('code') ?? ''), { method: 'PUT', body: m[1] })
    }
    return res
  }
}
