import { FormSave } from '../components/SaveBar'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ActionIcon, Alert, Badge, Box, Button, Card, Group, Menu, Modal, PasswordInput, Progress, Select, Skeleton, Stack, Switch, Table, Text, TextInput, Tooltip } from '@mantine/core'
import { Ban, Check, CircleCheck, Cloud, Copy, Ellipsis, Info, Laptop, Lock, Pencil, Plus, TriangleAlert, Unplug, UserCheck, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SyncDevice, SyncOverview, User } from '@shared/types'
import { isNewer } from '@shared/version'
import { call, showError, showOk } from '../api'
import { askPassword, confirmAction } from '../components/common'
import { L } from '../components/FieldLabel'
import { WhoPicker } from '../components/WhoPicker'
import { Swap } from '../components/Swap'
import { ListSkeleton } from '../components/Loading'
import { useSession } from '../session'
import { localTime, SameData, useSync } from '../components/SyncBadge'
import { SectionCard } from '../components/SectionCard'

/** Settings > Laptops: several laptops on the same data. */
export default function LaptopsTab(): JSX.Element {
  const { t } = useTranslation()
  const s = useSync()
  if (!s) return <ListSkeleton />
  return s.on ? <Connected /> : (
    <Stack gap="lg">
      <TurnOn name={s.hostname} ready={s.ready} detached={s.reason === 'detached'} />
      <HowLinked />
    </Stack>
  )
}

function TurnOn({ name: host, ready, detached }: { name: string; ready: boolean; detached: boolean }): JSX.Element {
  const { t } = useTranslation()
  const [code, setCode] = useState('')
  const [name, setName] = useState(host)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="laptops-on"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await call('sync:enable', { code: ready ? undefined : code, name, password: pw })
          showOk(t('sync.turnedOn'))
        } catch (err) {
          showError(err)
        } finally {
          setBusy(false)
        }
      }}
    >
      <div>
        <Group gap={8} mb={6}><Cloud size={20} /><Text fw={600}>{t('sync.title')}</Text></Group>
        <Text size="sm" c="dimmed">{t('sync.about')}</Text>
        <Stack gap={8} mt="md">
          {['about1', 'about2', 'about3', 'about4'].map((k) => <Text key={k} size="sm">• {t(`sync.${k}`)}</Text>)}
        </Stack>
        {detached && <Alert mt="md" color="orange" variant="light" icon={<TriangleAlert size={18} />}>{t('sync.detached')}</Alert>}
      </div>
      <Stack gap="sm">
        {ready
          ? <Alert color="teal" variant="light" icon={<CircleCheck size={18} />}>{t('sync.ready')}</Alert>
          : <PasswordInput label={<L k="sync.setupCode" />} value={code} onChange={(e) => setCode(e.currentTarget.value)} classNames={{ innerInput: 'ltr' }} required />}
        <TextInput label={<L k="sync.laptopName" />} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} required />
        <PasswordInput label={<L k="settings.yourPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
        <Button type="submit" loading={busy} disabled={(!ready && !code) || !name || !pw}>{t('sync.turnOn')}</Button>
        <Alert color="gray" variant="light" p="xs" icon={<Info size={16} />}><Text size="xs">{t('sync.onlyFirst')}</Text></Alert>
      </Stack>
    </form>
  )
}

const n = (x: number): string => x.toLocaleString('en-US')
const size = (b: number): string => (b >= 1e9 ? `${+(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`)

/** One limit of the service as a bar: black, orange from 70%, red from 90%. */
function Limit({ label, used, of, text }: { label: string; used: number; of: number; text: string }): JSX.Element {
  const pct = of ? Math.min(100, (used / of) * 100) : 0
  return (
    <div>
      <Group justify="space-between" mb={4} wrap="nowrap" gap="xs">
        <Text size="sm">{label}</Text>
        <Text size="sm" fw={600} className="num ltr">{text}</Text>
      </Group>
      <Progress value={pct > 0 ? Math.max(pct, 0.6) : 0} size={10} color={pct >= 90 ? 'red' : pct >= 70 ? 'orange' : undefined} aria-label={label} />
      <Text size="xs" c="dimmed" mt={4} className="num">{pct > 0 && pct < 0.1 ? '< 0.1' : pct.toFixed(pct < 10 ? 1 : 0)}%</Text>
    </div>
  )
}

/** How separate copies of the app come to share the same data, and why other clinics never do. */
function HowLinked(): JSX.Element {
  const { t } = useTranslation()
  const box = (icon: ReactNode, title: string, sub: string): JSX.Element => (
    <div className="link-box">
      {icon}
      <Text size="sm" fw={600}>{title}</Text>
      <Text size="xs" c="dimmed">{sub}</Text>
    </div>
  )
  return (
    <SectionCard title={t('sync.how')} padding="md">
      <div className="link-flow">
        {box(<Laptop size={22} strokeWidth={1.6} />, t('sync.howA'), t('sync.howAsub'))}
        <span className="link-line"><Lock size={13} /></span>
        {box(<Cloud size={22} strokeWidth={1.6} />, t('sync.howS'), t('sync.howSsub'))}
        <span className="link-line"><Lock size={13} /></span>
        {box(<Laptop size={22} strokeWidth={1.6} />, t('sync.howB'), t('sync.howBsub'))}
      </div>
      <Stack gap={6} mt="md">
        {['how1', 'how2', 'how3'].map((k, i) => (
          <Group key={k} gap={10} wrap="nowrap" align="flex-start">
            <span className="doc-no">{i + 1}</span>
            <Text size="sm">{t(`sync.${k}`)}</Text>
          </Group>
        ))}
        <Group gap={10} wrap="nowrap" align="flex-start">
          <Ban size={16} style={{ flexShrink: 0, marginInline: 4, marginTop: 2 }} />
          <Text size="sm">{t('sync.how4')}</Text>
        </Group>
      </Stack>
    </SectionCard>
  )
}

function Connected(): JSX.Element {
  const { t } = useTranslation()
  const s = useSync()
  const [d, setD] = useState<SyncOverview | null>(null)
  const [adding, setAdding] = useState(false)
  const [naming, setNaming] = useState<SyncDevice | null>(null)
  const [name, setName] = useState('')
  const [people, setPeople] = useState<User[]>([])
  const [picking, setPicking] = useState<SyncDevice | null>(null)
  const [who, setWho] = useState<number[] | null>(null)
  const [pw, setPw] = useState('')
  const [saving, setSaving] = useState(false)
  /** A save in a pop-up: its button spins until it is done. */
  const save = (work: Promise<unknown>, done: () => void): void => {
    setSaving(true)
    work.then(done).catch(showError).finally(() => setSaving(false))
  }
  useEffect(() => { call<User[]>('users:list').then(setPeople).catch(() => {}) }, [s?.last])
  const load = useCallback(() => {
    call<SyncOverview>('sync:devices').then(setD).catch(() => {})
  }, [])
  useEffect(load, [load, s?.last, s?.state])
  // Live: at once when someone connects or leaves, and for laptops that went silent.
  useEffect(() => {
    const off = window.api.on('data:changed', load)
    const h = setInterval(load, 20_000)
    return () => { off(); clearInterval(h) }
  }, [load])
  const person = (id: number | null): string => people.find((u) => u.id === id)?.display_name ?? '—'
  const live = d?.rows.filter((x) => x.connected).length ?? 0
  // The newest version any laptop/iPad of the clinic runs: the others are marked "Needs update" (and are told so).
  const newest = d?.rows.filter((x) => !x.blocked && !x.pending && x.version).reduce<string | null>((a, x) => (isNewer(x.version, a) ? x.version : a), null) ?? null
  const cancel = async (x: SyncDevice): Promise<void> => {
    if (!(await confirmAction({ title: t('sync.cancelInvite'), message: t('sync.cancelInviteText', { name: x.name }), danger: true }))) return
    if (await askPassword({ title: t('sync.cancelInvite'), label: t('settings.yourPassword'), run: (password) => call('sync:block', { id: x.id, password }) })) { showOk(t('sync.inviteCancelled')); load() }
  }

  const block = async (x: SyncDevice): Promise<void> => {
    if (!(await confirmAction({ title: t('sync.block'), message: t('sync.blockConfirm', { name: x.name }), danger: true }))) return
    if (await askPassword({ title: t('sync.block'), label: t('settings.yourPassword'), run: (password) => call('sync:block', { id: x.id, password }) })) { showOk(t('sync.blocked')); load() }
  }
  const leave = async (): Promise<void> => {
    if (!(await confirmAction({ title: t('sync.leave'), message: t('sync.leaveConfirm'), danger: true }))) return
    await askPassword({ title: t('sync.leave'), label: t('settings.yourPassword'), run: (password) => call('sync:leave', { password }) })
  }
  const old = (x: SyncDevice): boolean => !x.blocked && !x.me && !!x.seen && Date.now() - new Date(x.seen).getTime() > 60 * 86_400_000
  return (
    <Stack>
      {s?.state === 'problem' && <Alert color="red" variant="light" icon={<TriangleAlert size={18} />}>{t(`sync.problem.${s.reason}`, t('sync.problem.other', { code: s.reason }))}</Alert>}
      {d?.rows.some(old) && <Alert color="orange" variant="light" icon={<Info size={18} />}>{t('sync.away')}</Alert>}
      <Group justify="space-between">
        <div>
          {!d ? <Skeleton height={14} width={130} my={5} radius="sm" /> : d.online
            ? <Group gap={8} wrap="nowrap"><span className="live-dot on" /><Text size="sm" fw={600}>{t('sync.connectedCount', { n: live, of: d.rows.filter((x) => !x.blocked && !x.pending).length })}</Text></Group>
            : <Text size="sm" fw={600}>{t('sync.cantSee')}</Text>}
          <Text size="sm" c="dimmed">{t('sync.about')}</Text>
          {d && <Box mt={8}><SameData check={d.check} rows={d.rows} big /></Box>}
        </div>
        <Button leftSection={<Plus size={16} />} onClick={() => setAdding(true)} disabled={s?.state !== 'online'}>{t('sync.add')}</Button>
      </Group>
      <Table highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={70}>{t('sync.letter')}</Table.Th>
            <Table.Th>{t('sync.laptopName')}</Table.Th>
            <Table.Th>{t('sync.who')}</Table.Th>
            <Table.Th>{t('sync.loggedIn')}</Table.Th>
            <Table.Th w={180}>{t('sync.connection')}</Table.Th>
            <Table.Th w={110}>{t('sync.version')}</Table.Th>
            <Table.Th w={150}>{t('common.status')}</Table.Th>
            <Table.Th w={60} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {d?.rows.map((x) => (
            <Table.Tr key={x.id} style={{ opacity: x.blocked ? 0.5 : 1 }}>
              <Table.Td><span className="doc-no">{x.letter}</span></Table.Td>
              <Table.Td><Group gap={8} wrap="nowrap"><Laptop size={16} /><Text size="sm" fw={600}>{x.name}</Text>{x.me && <Badge size="xs" variant="light" color="gray">{t('sync.this')}</Badge>}</Group></Table.Td>
              <Table.Td c="dimmed">{x.users === null ? t('sync.everyone') : x.users.map((i) => people.find((u) => u.id === i)?.display_name ?? '?').join(' · ')}</Table.Td>
              <Table.Td>
                {x.connected || x.me ? <Text size="sm">{person(x.user)}</Text>
                  : x.user !== null ? <Text size="sm" c="dimmed">{t('sync.lastUser', { name: person(x.user) })}</Text>
                  : <Text size="sm" c="dimmed">—</Text>}
              </Table.Td>
              <Table.Td>
                {x.pending ? <Text size="sm" c="dimmed">{t('sync.inviteUntil')} <span className="num">{localTime(x.pending)}</span></Text>
                  : x.connected ? <Group gap={8} wrap="nowrap"><span className="live-dot on" /><Text size="sm">{t('sync.connectedNow')}</Text></Group>
                  : !d.online ? <Text size="sm" c="dimmed">{t('sync.unknown')}</Text>
                  : <div><Group gap={8} wrap="nowrap"><span className="live-dot" /><Text size="sm" c="dimmed">{t('sync.notConnected')}</Text></Group><Text size="xs" c="dimmed" className="num">{x.seen ? localTime(x.seen) : t('sync.never')}</Text></div>}
              </Table.Td>
              <Table.Td className="num" c="dimmed">{x.version ?? '—'}</Table.Td>
              <Table.Td>
                {x.pending ? <Badge color="gray" variant="light">{t('sync.invited')}</Badge>
                  : x.blocked ? <Badge color="red" variant="light">{t('sync.isBlocked')}</Badge>
                  : !d.online ? <Badge color="gray" variant="light">{t('sync.unknown')}</Badge>
                  : isNewer(newest, x.version) ? <Badge color="orange" variant="light">{t('sync.needsUpdate')}</Badge>
                  : x.check === 'same' ? <Badge color="teal" variant="light">{t('sync.match.same')}</Badge>
                  : x.check === 'differ' ? <Tooltip label={x.diff.map((k) => t(`sync.kinds.${k}`)).join(' · ')} withArrow><Badge color="red" variant="light">{t('sync.match.differ')}</Badge></Tooltip>
                  : x.check === 'catching' ? <Badge color="orange" variant="light">{t('sync.match.catching')}</Badge>
                  : x.check === 'away' ? <Badge color="gray" variant="light">{t('sync.match.away')}</Badge>
                  : x.behind > 0 && !x.me ? <Badge color="orange" variant="light">{t('sync.behind', { n: x.behind })}</Badge>
                  : x.connected ? <Badge color="teal" variant="light">{t('sync.upToDate')}</Badge>
                  : <Badge color="gray" variant="light">{t('sync.nothingWaiting')}</Badge>}
              </Table.Td>
              <Table.Td>
                {x.pending && <ActionIcon variant="subtle" color="red" aria-label={t('sync.cancelInvite')} title={t('sync.cancelInvite')} onClick={() => void cancel(x)}><X size={16} /></ActionIcon>}
                {!x.blocked && !x.pending && (
                  <Menu>
                    <Menu.Target><ActionIcon variant="subtle" color="gray" aria-label={t('common.edit')}><Ellipsis size={16} /></ActionIcon></Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item leftSection={<Pencil size={14} />} onClick={() => { setNaming(x); setName(x.name) }}>{t('sync.rename')}</Menu.Item>
                      <Menu.Item leftSection={<UserCheck size={14} />} onClick={() => { setPicking(x); setWho(x.users); setPw('') }}>{t('sync.who')}</Menu.Item>
                      {x.me
                        ? <Menu.Item color="red" leftSection={<Unplug size={14} />} onClick={() => void leave()}>{t('sync.leave')}</Menu.Item>
                        : <Menu.Item color="red" leftSection={<Ban size={14} />} onClick={() => void block(x)}>{t('sync.block')}</Menu.Item>}
                    </Menu.Dropdown>
                  </Menu>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {!d && <ListSkeleton rows={3} />}
      {d?.online && (
        <SectionCard title={<L k="sync.limits" />} padding="md">
          <div className="limits">
            <Limit label={t('sync.limitSpace')} used={d.used} of={d.limit} text={`${size(d.used)} / ${size(d.limit)}`} />
            <Limit label={t('sync.limitRequests')} used={d.today.requests} of={d.perDay.requests} text={`${n(d.today.requests)} / ${n(d.perDay.requests)}`} />
            <Limit label={t('sync.limitRows')} used={d.today.rows} of={d.perDay.rows} text={`${n(d.today.rows)} / ${n(d.perDay.rows)}`} />
          </div>
          <Text size="xs" c="dimmed" mt="sm">{t('sync.mailbox')}</Text>
        </SectionCard>
      )}
      <HowLinked />
      <Invite opened={adding} people={people} onClose={() => { setAdding(false); load() }} />
      <Modal opened={!!picking} onClose={() => setPicking(null)} title={picking ? `${t('sync.who')}: ${picking.name}` : ''}>
        <form onSubmit={(e) => { e.preventDefault(); if (picking) save(call('sync:users', { id: picking.id, users: who, password: pw }), () => { showOk(t('common.saved')); setPicking(null); load() }) }}>
          <Stack>
            <WhoPicker users={people} value={who} onChange={setWho} />
            <PasswordInput label={<L k="settings.yourPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
            <FormSave onCancel={() => setPicking(null)} loading={saving} disabled={!pw || (who !== null && who.length === 0)} />
          </Stack>
        </form>
      </Modal>
      <Modal opened={!!naming} onClose={() => setNaming(null)} title={t('sync.rename')} size="sm">
        <form onSubmit={(e) => { e.preventDefault(); if (naming) save(call('sync:rename', { id: naming.id, name }), () => { setNaming(null); load() }) }}>
          <Stack>
            <TextInput label={<L k="sync.laptopName" />} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} data-autofocus required />
            <FormSave onCancel={() => setNaming(null)} loading={saving} disabled={!name.trim()} />
          </Stack>
        </form>
      </Modal>
    </Stack>
  )
}

/** Choose the person, get their invitation, send it. They paste it and type their password. */
function Invite({ opened, onClose, people }: { opened: boolean; onClose: () => void; people: User[] }): JSX.Element {
  const { t } = useTranslation()
  const { settings } = useSession()
  const [user, setUser] = useState<string | null>(null)
  const [shared, setShared] = useState(false)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<{ link: string; until: string } | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!opened) return
    setUser(null)
    setShared(false)
    setPw('')
    setMade(null)
  }, [opened])
  const person = people.find((u) => String(u.id) === user)
  const text = t('sync.inviteText', { clinic: settings?.clinicName ?? '', link: made?.link ?? '', username: person?.username ?? '', until: made ? localTime(made.until) : '' })
  return (
    <Modal opened={opened} onClose={onClose} title={t('sync.add')} closeOnClickOutside={!made}>
      {!made ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setBusy(true)
            call<{ link: string; until: string }>('sync:invite', { user: Number(user), shared, password: pw }).then(setMade).catch(showError).finally(() => setBusy(false))
          }}
        >
          <Stack>
            <Select label={<L k="sync.person" />} data={people.filter((u) => u.active).map((u) => ({ value: String(u.id), label: `${u.display_name} (${u.username})` }))} value={user} onChange={setUser} searchable required data-autofocus />
            <Switch label={<L k="sync.shared" />} checked={shared} onChange={(e) => setShared(e.currentTarget.checked)} />
            <PasswordInput label={<L k="settings.yourPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
            <Alert color="gray" variant="light" p="xs"><Text size="xs">{t('sync.holdsAll')}</Text></Alert>
            <Group justify="flex-end">
              <Button type="submit" loading={busy} disabled={!user || !pw}>{t('sync.makeInvite')}</Button>
            </Group>
          </Stack>
        </form>
      ) : (
        <Stack>
          <div className="join-code" style={{ fontSize: 13 }}>{made.link}</div>
          <Text size="sm">{t('sync.sendIt', { name: person?.display_name ?? '' })}</Text>
          <Text size="xs" c="dimmed">{t('sync.inviteHint', { date: localTime(made.until) })}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.close')}</Button>
            <Button
              leftSection={<Swap k={copied}>{copied ? <Check size={16} /> : <Copy size={16} />}</Swap>}
              onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); showOk(t('sync.copied')) })}
            >
              {t('sync.copyInvite')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  )
}
