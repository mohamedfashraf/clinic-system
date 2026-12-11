export {}

declare global {
  interface Window {
    api: {
      invoke: (channel: string, payload?: unknown) => Promise<import('../shared/types').ApiResult<unknown>>
      on: (event: string, cb: (data: unknown) => void) => () => void
      /** 'ios' in the iPhone/iPad app (ios/app WebController.swift); not set on Windows. */
      platform?: 'ios'
    }
  }
}
