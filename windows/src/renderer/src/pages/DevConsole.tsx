import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Badge, Button, Card, Group, Pagination, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Table, Tabs, Text, Title } from '@mantine/core'
import { Activity, Bug, Cloud, Database, HardDrive, KeyRound, LogOut, MonitorCog, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AuditPage, DevHealth, DevLogEntry } from '@shared/types'
import { call, showError } from '../api'
import { short } from '../format'
import { useSession } from '../session'
import { LangSwitch } from '../components/Layout'
import { L } from '../components/FieldLabel'
import { Empty } from '../components/Empty'
import { ListSkeleton } from '../components/Loading'
import { UpdateCheck } from '../components/AppFooter'

/** The developer's own interface: how the app is doing on this laptop and the others. Never clinic data. */

/** Kept left to right inside Arabic text, so 184 KB does not turn into KB 184. */
const iso = (s: string): string => '⁦' + s + '⁩'
const bytes = (n: number): string => iso(n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)
const since = (s: number): string => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  return iso(d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`)
}
const when = (s: string | null | undefined): string => short(s?.replace('T', ' '))

/** Refreshes by itself every few seconds while it is on screen, and after every change. */
function useLive<T>(channel: string, payload?: unknown, every = 5000): [T | null, () => void] {
  const [v, setV] = useState<T | null>(null)
  const key = JSON.stringify(payload ?? null)
  const load = useCallback(() => void call<T>(channel, payload).then(setV).catch(showError), [channel, key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load()
    const h = setInterval(load, every)
    const off = window.api.on('data:changed', load)
    return () => {
      clearInterval(h)
      off()
    }
  }, [load, every])
  return [v, load]
}

function Row({ k, children }: { k: string; children: ReactNode }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Group justify="space-between" wrap="nowrap" gap="xs">
      <Text size="sm" c="dimmed">{t(k)}</Text>
      <Text size="sm" className="num" ta="end" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{children}</Text>
    </Group>
  )
}

function Box({ title, icon, children, level }: { title: string; icon: ReactNode; children: ReactNode; level?: 'ok' | 'warn' | 'bad' }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Card withBorder padding="sm">
      <Group justify="space-between" mb={8} wrap="nowrap">
        <Group gap={6} wrap="nowrap">{icon}<Text fw={600}>{t(title)}</Text></Group>
        {level && <Badge size="sm" variant={level === 'ok' ? 'light' : 'filled'} color={level === 'ok' ? 'gray' : level === 'warn' ? 'orange' : 'red'}>{t(`dev.level.${level}`)}</Badge>}
      </Group>
      <Stack gap={4}>{children}</Stack>
    </Card>
  )
}

function Health(): JSX.Element {
  const { t } = useTranslation()
  const [h, load] = useLive<DevHealth>('dev:health', undefined, 10000)
  if (!h) return <ListSkeleton rows={8} />
  const dbOk = h.database.check === 'ok' && h.database.version === h.database.latest
  const syncLevel = !h.sync.on ? undefined : h.sync.state === 'online' ? 'ok' : h.sync.state === 'problem' ? 'bad' : 'warn'
  const memLevel = h.app.memoryFree / h.app.memoryTotal < 0.1 ? 'warn' : 'ok'
  return (
    <Stack gap="sm">
      <Group justify="flex-end">
        <Button size="xs" variant="default" leftSection={<RefreshCw size={14} />} onClick={load}>{t('dev.refresh')}</Button>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
        <Box title="dev.app" icon={<MonitorCog size={16} />} level={memLevel}>
          <Row k="dev.version">{h.app.version}{h.app.packaged ? '' : ' (dev)'}</Row>
          <Row k="dev.engine">Electron {h.app.electron} · Node {h.app.node}</Row>
          <Row k="dev.os">{h.app.os}</Row>
          <Row k="dev.cpu">{h.app.cpus} × {h.app.cpu}</Row>
          <Row k="dev.memory">{bytes(h.app.appMemory)} · {t('dev.free', { n: bytes(h.app.memoryFree), of: bytes(h.app.memoryTotal) })}</Row>
          <Row k="dev.running">{since(h.app.appUptime)} · {t('dev.pcOn', { t: since(h.app.pcUptime) })}</Row>
          <Group mt={4}><UpdateCheck /></Group>
        </Box>
        <Box title="dev.database" icon={<Database size={16} />} level={dbOk ? 'ok' : 'bad'}>
          <Row k="dev.check">{h.database.check}</Row>
          <Row k="dev.schema">{h.database.version} / {h.database.latest}</Row>
          <Row k="dev.size">{bytes(h.database.bytes)}</Row>
          <Row k="dev.dataFolder">{bytes(h.folders.data.bytes)} · {t('dev.files', { n: h.folders.data.files })}</Row>
          <Row k="dev.photos">{bytes(h.folders.photos.bytes)} · {t('dev.files', { n: h.folders.photos.files })}</Row>
          <Row k="dev.emailWaiting">{h.emailWaiting}</Row>
        </Box>
        <Box title="dev.backups" icon={<HardDrive size={16} />} level={h.backup.level}>
          <Row k="dev.lastBackup">{when(h.backup.last)}</Row>
          {h.backup.error && <Row k="dev.error">{h.backup.error}</Row>}
          <Row k="dev.kept">{h.backups.count} · {bytes(h.backups.bytes)}</Row>
          <Row k="dev.copy">{h.backup.copyDir ? when(h.backup.lastCopy) : t('dev.none')}</Row>
          {h.backup.copyError && <Row k="dev.error">{h.backup.copyError}</Row>}
          {h.backup.missingPhotos > 0 && <Row k="dev.missingPhotos">{h.backup.missingPhotos}</Row>}
        </Box>
      </SimpleGrid>
      <Box title="dev.sync" icon={<Cloud size={16} />} level={syncLevel}>
        {!h.sync.on ? (
          <Text size="sm" c="dimmed">{t('dev.syncOff')}</Text>
        ) : (
          <>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={4} verticalSpacing={4}>
              <Row k="dev.state">{t(`sync.state.${h.sync.state}`)}{h.sync.reason ? ` · ${h.sync.reason}` : ''}</Row>
              <Row k="dev.lastSync">{when(h.sync.last)}</Row>
              <Row k="dev.waiting">{h.sync.waiting}</Row>
              <Row k="dev.thisLaptop">{h.sync.letter} · {h.sync.name ?? h.sync.hostname}</Row>
              {h.laptops && <Row k="dev.storage">{bytes(h.laptops.used)} / {bytes(h.laptops.limit)}</Row>}
              {h.laptops && <Row k="dev.today">{t('dev.requests', { n: h.laptops.today.requests, of: h.laptops.perDay.requests })} · {t('dev.writes', { n: h.laptops.today.rows, of: h.laptops.perDay.rows })}</Row>}
            </SimpleGrid>
            {h.laptops && (
              <ScrollArea mt="xs">
                <Table fz="sm" verticalSpacing={4}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('dev.laptop')}</Table.Th>
                      <Table.Th>{t('dev.state')}</Table.Th>
                      <Table.Th>{t('dev.version')}</Table.Th>
                      <Table.Th>{t('dev.lastSeen')}</Table.Th>
                      <Table.Th>{t('dev.behind')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {h.laptops.rows.map((d) => (
                      <Table.Tr key={d.id} style={{ opacity: d.blocked ? 0.5 : 1 }}>
                        <Table.Td>{d.letter} · {d.name}{d.me ? ` (${t('dev.thisOne')})` : ''}</Table.Td>
                        <Table.Td>
                          <Badge size="sm" variant={d.connected ? 'filled' : 'light'} color={d.blocked ? 'red' : d.connected ? 'dark' : 'gray'}>
                            {t(d.blocked ? 'dev.blocked' : d.pending ? 'dev.invited' : d.connected ? 'dev.online' : 'dev.offline')}
                          </Badge>
                        </Table.Td>
                        <Table.Td className="num">{d.version ?? '—'}</Table.Td>
                        <Table.Td className="num">{when(d.seen)}</Table.Td>
                        <Table.Td className="num">{d.behind}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            )}
          </>
        )}
      </Box>
      <Box title="dev.tables" icon={<Activity size={16} />}>
        <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }} spacing="lg" verticalSpacing={2} dir="ltr">
          {h.database.tables.map((x) => (
            <Group key={x.table} justify="space-between" wrap="nowrap" gap={6}>
              <Text size="xs" c="dimmed" className="ltr">{x.table}</Text>
              <Text size="xs" className="num">{x.rows}</Text>
            </Group>
          ))}
        </SimpleGrid>
      </Box>
    </Stack>
  )
}

const PER_PAGE = 50

function Logins(): JSX.Element {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [action, setAction] = useState('all')
  const [user, setUser] = useState<string | null>(null)
  const [p] = useLive<AuditPage>('dev:logins', { actions: action === 'all' ? [] : [action], username: user ?? undefined, limit: PER_PAGE, offset: (page - 1) * PER_PAGE })
  useEffect(() => setPage(1), [action, user])
  const who = (r: AuditPage['rows'][number]): string => {
    if (r.action !== 'login_failed') return r.username ?? '—'
    try {
      return (JSON.parse(r.details ?? '{}') as { user?: string }).user ?? '?'
    } catch {
      return '?'
    }
  }
  const at = (r: AuditPage['rows'][number]): string => {
    if (r.action === 'login_failed') {
      try {
        return when((JSON.parse(r.details ?? '{}') as { at?: string }).at ?? r.at)
      } catch {
        /* the time it was written */
      }
    }
    return when(r.at)
  }
  return (
    <Stack gap="sm">
      <Group gap="sm" align="flex-end">
        <SegmentedControl size="xs" value={action} onChange={setAction} data={['all', 'login', 'logout', 'login_failed'].map((v) => ({ value: v, label: t(v === 'all' ? 'dev.all' : `audit.${v}`) }))} />
        <Select size="xs" w={200} label={<L k="dev.user" />} data={p?.users ?? []} value={user} onChange={setUser} clearable searchable placeholder={t('dev.all')} />
      </Group>
      {p && p.rows.length === 0 ? (
        <Empty icon={<KeyRound size={28} />} text={t('dev.noLogins')} />
      ) : (
        <Table fz="sm" verticalSpacing={4} highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('dev.when')}</Table.Th>
              <Table.Th>{t('dev.what')}</Table.Th>
              <Table.Th>{t('dev.user')}</Table.Th>
              <Table.Th>{t('dev.laptop')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {p?.rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td className="num">{at(r)}</Table.Td>
                <Table.Td>
                  <Badge size="sm" variant={r.action === 'login_failed' ? 'filled' : 'light'} color={r.action === 'login_failed' ? 'red' : r.action === 'login' ? 'dark' : 'gray'}>{t(`audit.${r.action}`)}</Badge>
                </Table.Td>
                <Table.Td className="ltr">{who(r)}</Table.Td>
                <Table.Td>{r.laptop ? `${r.laptop}${r.laptopName ? ' · ' + r.laptopName : ''}` : '—'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {!p && <ListSkeleton />}
      {p && p.total > PER_PAGE && <Pagination size="sm" total={Math.ceil(p.total / PER_PAGE)} value={page} onChange={setPage} />}
    </Stack>
  )
}

function Errors(): JSX.Element {
  const { t } = useTranslation()
  const [list] = useLive<DevLogEntry[]>('dev:errors')
  const [level, setLevel] = useState('all')
  const rows = (list ?? []).filter((e) => level === 'all' || e.level === level)
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <SegmentedControl size="xs" value={level} onChange={setLevel} data={[{ value: 'all', label: t('dev.all') }, { value: 'error', label: t('dev.errorsOnly') }, { value: 'warn', label: t('dev.warnings') }]} />
        <Text size="xs" c="dimmed">{t('dev.errorsHint')}</Text>
      </Group>
      {!list ? <ListSkeleton /> : rows.length === 0 ? (
        <Empty icon={<Bug size={28} />} text={t('dev.noErrors')} />
      ) : (
        <Stack gap={6}>
          {rows.map((e, i) => (
            <Card key={i} withBorder padding="xs">
              <Group gap={8} mb={4}>
                <Badge size="xs" color={e.level === 'error' ? 'red' : 'orange'}>{t(e.level === 'error' ? 'dev.errorOne' : 'dev.warningOne')}</Badge>
                <Text size="xs" c="dimmed" className="num">{when(new Date(e.at).toLocaleString('sv'))}</Text>
              </Group>
              <Text size="xs" ff="monospace" className="ltr" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.text}</Text>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  )
}

export default function DevConsole(): JSX.Element {
  const { t } = useTranslation()
  const { user, logout, settings } = useSession()
  const [tab, setTab] = useState<string | null>('health')
  const clinic = settings ? (document.documentElement.lang === 'ar' && settings.clinicNameAr) || settings.clinicName : ''
  return (
    <div className="dev-console">
      <header>
        <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
          <Bug size={20} />
          <div style={{ minWidth: 0 }}>
            <Title order={5} lh={1.2}>{t('dev.title')}</Title>
            <Text size="xs" c="dimmed" truncate>{clinic} · {user?.username}</Text>
          </div>
        </Group>
        <Group gap="xs" wrap="nowrap">
          <LangSwitch />
          <Button size="xs" variant="default" leftSection={<LogOut size={14} />} onClick={() => void logout()}>{t('nav.logout')}</Button>
        </Group>
      </header>
      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List px="md">
          <Tabs.Tab value="health" leftSection={<Activity size={16} />}>{t('dev.health')}</Tabs.Tab>
          <Tabs.Tab value="logins" leftSection={<KeyRound size={16} />}>{t('dev.logins')}</Tabs.Tab>
          <Tabs.Tab value="errors" leftSection={<Bug size={16} />}>{t('dev.errors')}</Tabs.Tab>
        </Tabs.List>
        <div className="dev-body">
          <Tabs.Panel value="health"><Health /></Tabs.Panel>
          <Tabs.Panel value="logins"><Logins /></Tabs.Panel>
          <Tabs.Panel value="errors"><Errors /></Tabs.Panel>
        </div>
      </Tabs>
    </div>
  )
}
