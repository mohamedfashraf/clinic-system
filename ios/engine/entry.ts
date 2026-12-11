/*
 * The iPhone/iPad engine: the Windows app's main process (windows/src/main), unchanged, on iOS stand-ins for Node and
 * Electron (./shims). Swift loads this file into JavaScriptCore and talks to it through globalThis.__cm.
 */
import './globals'
import { N } from './native'
import { invoke, start } from './shims/electron'
import '../../windows/src/main/index'

/** Swift asks: run a channel and answer through __native.reply(id, json). */
function invokeCb(channel: string, payload: string, id: number): void {
  invoke(channel, payload).then(
    (json) => N().reply(id, json),
    (e) => N().reply(id, JSON.stringify({ ok: false, error: 'internal', message: String((e as Error)?.message ?? e) }))
  )
}

;(globalThis as Record<string, unknown>).__cm = { invoke, invokeCb, start }
