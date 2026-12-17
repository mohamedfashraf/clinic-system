import { useCallback, useEffect, useState } from 'react'
import { Swap } from './Swap'
import { Badge, Button, Group, Popover, Stack, Text, UnstyledButton } from '@mantine/core'
import { Cloud, CloudOff, RefreshCw, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SyncDevice, SyncStatus } from '@shared/types'
import { call, showError } from '../api'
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
    // Windows knows at once when the network goes away.
    const net = (): void => void call('sync:now').catch(() => {})
    window.addEventListener('online', net)
    window.addEventListener('offline', net)
    const h = setInterval(load, 5_000)
    return () => {
      off()
      window.removeEventListener('online', net)
      window.removeEventListener('offline', net)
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
export { local as localTime }

/** In the header of every page: Online, Offline, Sending..., or what is wrong. */
export function SyncBadge({ tiny, s }: { tiny?: boolean; s: SyncStatus | null }): JSX.Element | null {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<SyncDevice[]>([])
  useEffect(() => {
    if (!open || !isAdmin) return
    const load = (): void => void call<{ rows: SyncDevice[] }>('sync:devices').then((r) => setList(r.rows)).catch(() => {})
    load()
    return window.api.on('data:changed', load)
  }, [open, isAdmin, s?.last])
  if (!s || !s.on) return null

  const busy = s.state === 'online' && s.waiting > 0
  const color = s.state === 'online' ? 'teal' : s.state === 'problem' ? 'red' : 'gray'
  const text = busy ? t('sync.sending', { n: s.waiting }) : t(`sync.state.${s.state}`)
  const Icon = s.state === 'problem' ? TriangleAlert : s.state === 'connecting' || busy ? RefreshCw : s.state === 'online' ? Cloud : CloudOff
  return (
    <Popover opened={open} onChange={setOpen} position="bottom-end" width={300} shadow="md" radius="sm">
      <Popover.Target>
        <UnstyledButton onClick={() => setOpen((o) => !o)} aria-label={text} className="sync-badge">
          <Badge size="lg" color={color} variant="light" leftSection={<Swap k={s.state === 'connecting' || busy ? 'busy' : s.state}><Icon size={14} className={s.state === 'connecting' ? 'cm-spin' : undefined} /></Swap>}>
            {tiny ? null : text}
          </Badge>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown p="sm">
        <Stack gap={8}>
          <Text size="sm" fw={600}>{text}</Text>
          <Text size="xs" c="dimmed">{s.state === 'problem' ? t(`sync.problem.${s.reason}`, t('sync.problem.other', { code: s.reason })) : t(`sync.hint.${s.state}`)}</Text>
          {s.reason === 'update_needed' && <NeedUpdate />}
          <Text size="xs" c="dimmed" className="num">{t('sync.lastSync', { date: local(s.last) })}{s.waiting > 0 ? ` · ${t('sync.waiting', { n: s.waiting })}` : ''}</Text>
          {s.missingPhotos > 0 && <Text size="xs" c="dimmed">{t('sync.photosComing', { n: s.missingPhotos })}</Text>}
          {list.filter((d) => !d.blocked).map((d) => (
            <Group key={d.id} justify="space-between" wrap="nowrap" gap="xs">
              <Text size="sm" truncate><span className={d.connected ? 'live-dot on' : 'live-dot'} /> <b>{d.letter}</b> · {d.name}{d.me ? ` (${t('sync.this')})` : ''}</Text>
              <Text size="xs" c="dimmed" className="num" style={{ flexShrink: 0 }}>{d.me ? '' : d.connected ? t('sync.connectedNow') : local(d.seen)}</Text>
            </Group>
          ))}
          <Button size="xs" variant="default" leftSection={<RefreshCw size={14} />} onClick={() => call('sync:now').catch(showError)}>{t('sync.now')}</Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}
