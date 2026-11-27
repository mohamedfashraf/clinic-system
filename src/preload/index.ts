import { contextBridge, ipcRenderer } from 'electron'

// The renderer only gets this narrow API: invoke a named channel, and listen to update events.
const CHANNEL = /^[a-z]+:[A-Za-z]+$/
const EVENTS = ['updater:status', 'data:changed']

contextBridge.exposeInMainWorld('api', {
  invoke: (channel: string, payload?: unknown) => {
    if (!CHANNEL.test(channel)) throw new Error('Invalid channel')
    return ipcRenderer.invoke(channel, payload)
  },
  on: (event: string, cb: (data: unknown) => void) => {
    if (!EVENTS.includes(event)) throw new Error('Invalid event')
    const listener = (_e: unknown, data: unknown): void => cb(data)
    ipcRenderer.on(event, listener)
    return () => ipcRenderer.removeListener(event, listener)
  }
})
