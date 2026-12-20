import { useCallback, useEffect, useState } from 'react'
import { Swap } from './Swap'
import { ListSkeleton } from './Loading'
import { Badge, Button, Group, Popover, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core'
import { CircleCheck, RefreshCw, RefreshCwOff, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SyncDevice, SyncOverview, SyncStatus } from '@shared/types'
import { call, showError } from '../api'
import { clock } from '../format'
import { useSession } from '../session'
import { UpdateCheck } from './AppFooter'

/** Sync waits for this laptop to be updated: look for the update at once and offer it here (it still never installs by itself). */
function NeedUpdate(): JSX.Element {
  useEffect(() => {
    call('updater:check').catch(() => {})
  }, [])
  return <UpdateCheck />
}

export function useSync(): SyncStatus | null {
  const [s, setS] = useState<SyncStatus | null>(null)
  const load = useCallback(() => {
    call<SyncStatus>('sync:status').then(setS).catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const off = window.api.on('data:changed', load)
    // Windows knows at once when the network goes away. Coming back to the app (iPad, another window) syncs at once too.
    let lastNudge = 0
    const net = (): void => {
      if (Date.now() - lastNudge < 5_000) return
      lastNudge = Date.now()
      void call('sync:now').catch(() => {})
    }
    const seen = (): void => void (document.visibilityState === 'visible' && net())
    window.addEventListener('online', net)
    window.addEventListener('offline', net)
    window.addEventListener('focus', net)
    document.addEventListener('visibilitychange', seen)
    const h = setInterval(load, 5_000)
    return () => {
      off()
      window.removeEventListener('online', net)
      window.removeEventListener('offline', net)
      window.removeEventListener('focus', net)
      document.removeEventListener('visibilitychange', seen)
      clearInterval(h)
    }
  }, [load])
  return s
}

const local = (iso: string | null): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
/** On screen: with AM / PM. */
export const localTime = (iso: string | null): string => clock(local(iso))

/** Short: only the time when it was today. */
const when = (iso: string | null): string => {
  const full = local(iso)
  return full.startsWith(local(new Date().toISOString()).slice(0, 10)) ? clock(full.slice(11)) : clock(full)
}

const kindNames = (t: (k: string) => string, tables: string[]): string => tables.map((x) => t(`sync.kinds.${x}`)).join('، ')

/** One line: do all laptops have the same data? Shown in the sync pop-up and on the Laptops page. */
export function SameData({ check, rows, big }: { check: SyncOverview['check']; rows: SyncDevice[]; big?: boolean }): JSX.Element | null {
  const { t, i18n } = useTranslation()
  if (!check) return null
  const sep = i18n.language === 'ar' ? '، ' : ', '
  const bad = rows.filter((d) => d.check === 'differ')
  const away = rows.filter((d) => d.check === 'away').map((d) => d.name).join(sep)
  const Icon = check === 'same' || check === 'away' ? CircleCheck : check === 'differ' ? TriangleAlert : RefreshCw
  const color = check === 'same' ? 'teal' : check === 'differ' ? 'red' : 'dimmed'
  return (
    <div className="same-data" data-check={check}>
      <Group gap={8} wrap="nowrap" align="flex-start">
        <Icon size={big ? 18 : 15} color={`var(--mantine-color-${color === 'dimmed' ? 'dimmed' : color + '-text'})`} className={check === 'catching' ? 'cm-spin' : undefined} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <Text size={big ? 'sm' : 'xs'} fw={600}>{t(`sync.overall.${check}`)}</Text>
          {check === 'differ' && <Text size="xs" c="dimmed">{bad.map((d) => `${d.name}: ${kindNames(t, d.diff).replaceAll('، ', sep)}`).join(' · ')}. {t('sync.differHint')}</Text>}
          {check === 'catching' && <Text size="xs" c="dimmed">{t('sync.catchingHint')}</Text>}
          {check === 'away' && <Text size="xs" c="dimmed">{t('sync.awayHint', { names: away })}</Text>}
        </div>
      </Group>
    </div>
  )
}

/** In the header of every page: Online, Offline, Sending..., or what is wrong. */
export function SyncBadge({ tiny, s }: { tiny?: boolean; s: SyncStatus | null }): JSX.Element | null {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [open, setOpen] = useState(false)
  const [found, setList] = useState<SyncDevice[] | null>(null)
  const [check, setCheck] = useState<SyncOverview['check']>(null)
  const list = found ?? []
  useEffect(() => {
    if (!open || !isAdmin) return
    const load = (): void => void call<SyncOverview>('sync:devices').then((r) => { setList(r.rows); setCheck(r.check) }).catch(() => {})
    load()
    // While a device is catching up, look again now and then: it turns to "the same" (or to "when it opens").
    const h = setInterval(load, 5_000)
    const off = window.api.on('data:changed', load)
    return () => {
      clearInterval(h)
      off()
    }
  }, [open, isAdmin, s?.last])
  if (!s || !s.on) return null
  // Who is logged in where: this device, then the connected ones, then the last seen.
  const rank = (d: SyncDevice): number => (d.me ? 0 : d.connected ? 1 : 2)
  const devices = list.filter((d) => !d.blocked && !d.pending).sort((a, b) => rank(a) - rank(b) || (b.seen ?? '').localeCompare(a.seen ?? ''))

  const busy = s.state === 'online' && s.waiting > 0
  const text = busy ? t('sync.sending', { n: s.waiting }) : t(`sync.state.${s.state}`)
  // Sync arrows in every state (owner's choice): still when online, turning while sending or connecting, crossed out offline.
  const Icon = s.state === 'problem' ? TriangleAlert : s.state === 'offline' || s.state === 'off' ? RefreshCwOff : RefreshCw
  return (
    <Popover opened={open} onChange={setOpen} position="bottom-end" width={300} shadow="md" radius="sm">
      <Popover.Target>
        {/* A plain round cloud like the other top-bar buttons; a small dot says the state (green online, grey offline,
            red problem), the words are in the tooltip and the window it opens. */}
        <Tooltip label={text} disabled={open}>
          <UnstyledButton onClick={() => setOpen((o) => !o)} aria-label={text} className="sync-badge" data-state={busy ? 'busy' : s.state}>
            <Swap k={s.state === 'connecting' || busy ? 'busy' : s.state}><Icon size={18} strokeWidth={1.8} className={s.state === 'connecting' || busy ? 'cm-spin' : undefined} /></Swap>
            <span className="sync-dot" />
          </UnstyledButton>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown p="sm">
        <Stack gap={8}>
          <Group justify="space-between" wrap="nowrap" gap="xs">
            <Text size="sm" fw={600}>{text}</Text>
            <Text size="xs" c="dimmed" className="num" ta="end">{t('sync.lastSync', { date: when(s.last) })}</Text>
          </Group>
          {s.state !== 'online' && <Text size="xs" c="dimmed">{s.state === 'problem' ? t(`sync.problem.${s.reason}`, t('sync.problem.other', { code: s.reason })) : t(`sync.hint.${s.state}`)}</Text>}
          {s.reason === 'update_needed' && <NeedUpdate />}
          {s.waiting > 0 && <Text size="xs" c="dimmed" className="num">{t('sync.waiting', { n: s.waiting })}</Text>}
          {s.missingPhotos > 0 && <Text size="xs" c="dimmed">{t('sync.photosComing', { n: s.missingPhotos })}</Text>}
          {isAdmin && found && <SameData check={check} rows={found} />}
          {isAdmin && !found && <ListSkeleton rows={2} />}
          {devices.length > 0 && (
            <div className="who-list">
              {devices.map((d) => (
                <div key={d.id} className="who-row" data-on={d.connected || d.me || undefined}>
                  <span className={d.connected || d.me ? 'live-dot on' : 'live-dot'} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Text size="sm" fw={600} truncate lh={1.3}>{d.userName ?? t('sync.nobodyYet')}</Text>
                    <Text size="xs" c="dimmed" truncate lh={1.3}>{d.letter} · {d.name}</Text>
                  </div>
                  <Text size="xs" c="dimmed" className="num" style={{ flexShrink: 0 }}>{d.me ? t('sync.this') : d.connected ? t('sync.onlineNow') : d.seen ? when(d.seen) : t('sync.never')}</Text>
                </div>
              ))}
            </div>
          )}
          <Button size="xs" variant="default" leftSection={<RefreshCw size={14} />} onClick={() => call('sync:now').catch(showError)}>{t('sync.now')}</Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}
