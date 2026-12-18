import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { can, canStock, type Page } from '@shared/access'
import type { AppStatus, SessionUser, Settings } from '@shared/types'
import { call } from './api'
import { setCurrency } from './format'

export type PublicSettings = Settings & { emailPassSet: boolean }

interface SessionCtx {
  status: AppStatus | null
  user: SessionUser | null
  isAdmin: boolean
  /** May the user use this page? (custom access) */
  can: (page: Page) => boolean
  /** May the user change stock this way? (admins, and staff for whom it was turned on) */
  canStock: (what: 'add' | 'remove' | 'both' | 'any') => boolean
  settings: PublicSettings | null
  refresh: () => Promise<void>
  reloadSettings: () => Promise<void>
  setSettings: (s: PublicSettings) => void
  logout: () => Promise<void>
  lastUsername: string
}

const Ctx = createContext<SessionCtx>(null as unknown as SessionCtx)

export function SessionProvider({ children }: { children: ReactNode }): JSX.Element {
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [settings, setSettingsState] = useState<PublicSettings | null>(null)
  const [lastUsername, setLastUsername] = useState('')

  const setSettings = useCallback((s: PublicSettings) => {
    setCurrency(s.currency)
    setSettingsState(s)
  }, [])

  const reloadSettings = useCallback(async () => {
    setSettings(await call<PublicSettings>('settings:get'))
  }, [setSettings])

  const refresh = useCallback(async () => {
    const s = await call<AppStatus>('app:status')
    setStatus(s)
    if (s.user) {
      setLastUsername(s.user.username)
      await reloadSettings()
    } else setSettingsState(null)
  }, [reloadSettings])

  const logout = useCallback(async () => {
    await call('auth:logout')
    await refresh()
  }, [refresh])

  useEffect(() => {
    void refresh()
    const onExpired = (): void => void refresh()
    window.addEventListener('cm:session-expired', onExpired)
    // This user was changed or disabled on another laptop, or a backup was restored for everyone.
    const off = window.api.on('data:changed', (d) => {
      const channel = (d as { channel?: string })?.channel
      if (channel === 'session:changed') onExpired()
      // Another laptop or the iPad changed the clinic's settings (name, phone, currency...): show them here too.
      else if (channel === 'sync:changed') void call<AppStatus>('app:status').then((st) => st.user && reloadSettings()).catch(() => {})
    })
    return () => {
      off()
      window.removeEventListener('cm:session-expired', onExpired)
    }
  }, [refresh, reloadSettings])

  const user = status?.user ?? null
  return (
    <Ctx.Provider
      value={{ status, user, isAdmin: user?.role === 'admin', can: (p) => can(user, p), canStock: (what) => canStock(user, what), settings, refresh, reloadSettings, setSettings, logout, lastUsername }}
    >
      {children}
    </Ctx.Provider>
  )
}

export const useSession = (): SessionCtx => useContext(Ctx)
