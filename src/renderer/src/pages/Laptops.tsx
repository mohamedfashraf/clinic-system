import { useCallback, useEffect, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Group, Menu, Modal, PasswordInput, Progress, Stack, Table, Text, TextInput } from '@mantine/core'
import { Ban, Cloud, Copy, Ellipsis, Info, Laptop, Pencil, Plus, TriangleAlert, Unplug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SyncDevice } from '@shared/types'
import { call, showError, showOk } from '../api'
import { askPassword, confirmAction } from '../components/common'
import { L } from '../components/FieldLabel'
import { localTime, useSync } from '../components/SyncBadge'

/** Settings > Laptops: several laptops on the same data. */
export default function LaptopsTab(): JSX.Element {
  const { t } = useTranslation()
  const s = useSync()
  if (!s) return <Stack />
  return s.on ? <Connected /> : <TurnOn name={s.hostname} detached={s.reason === 'detached'} />
}

function TurnOn({ name: host, detached }: { name: string; detached: boolean }): JSX.Element {
  const { t } = useTranslation()
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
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
          await call('sync:enable', { url, setupKey: key, name, password: pw })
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
        <TextInput label={<L k="sync.url" />} placeholder="clinic-sync.example.workers.dev" value={url} onChange={(e) => setUrl(e.currentTarget.value)} classNames={{ input: 'ltr' }} required />
        <PasswordInput label={<L k="sync.setupKey" />} value={key} onChange={(e) => setKey(e.currentTarget.value)} required />
        <TextInput label={<L k="sync.laptopName" />} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} required />
        <PasswordInput label={<L k="settings.yourPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
        <Button type="submit" loading={busy} disabled={!url || !key || !name || !pw}>{t('sync.turnOn')}</Button>
        <Text size="xs" c="dimmed">{t('sync.needService')}</Text>
      </Stack>
    </form>
  )
}

function Connected(): JSX.Element {
  const { t } = useTranslation()
  const s = useSync()
  const [d, setD] = useState<{ rows: SyncDevice[]; used: number; limit: number; online: boolean } | null>(null)
  const [adding, setAdding] = useState(false)
  const [naming, setNaming] = useState<SyncDevice | null>(null)
  const [name, setName] = useState('')
  const load = useCallback(() => {
    call<{ rows: SyncDevice[]; used: number; limit: number; online: boolean }>('sync:devices').then(setD).catch(() => {})
  }, [])
  useEffect(load, [load, s?.last, s?.state])

  const block = async (x: SyncDevice): Promise<void> => {
    if (!(await confirmAction({ title: t('sync.block'), message: t('sync.blockConfirm', { name: x.name }), danger: true }))) return
    const password = await askPassword({ title: t('sync.block'), label: t('settings.yourPassword') })
    if (!password) return
    call('sync:block', { id: x.id, password }).then(() => { showOk(t('sync.blocked')); load() }).catch(showError)
  }
  const leave = async (): Promise<void> => {
    if (!(await confirmAction({ title: t('sync.leave'), message: t('sync.leaveConfirm'), danger: true }))) return
    const password = await askPassword({ title: t('sync.leave'), label: t('settings.yourPassword') })
    if (password) call('sync:leave', { password }).catch(showError)
  }
  const old = (x: SyncDevice): boolean => !x.blocked && !x.me && !!x.seen && Date.now() - new Date(x.seen).getTime() > 60 * 86_400_000
  const pct = d && d.limit ? (d.used / d.limit) * 100 : 0
  return (
    <Stack>
      {s?.state === 'problem' && <Alert color="red" variant="light" icon={<TriangleAlert size={18} />}>{t(`sync.problem.${s.reason}`, t('sync.problem.other', { code: s.reason }))}</Alert>}
      {d?.rows.some(old) && <Alert color="orange" variant="light" icon={<Info size={18} />}>{t('sync.away')}</Alert>}
      <Group justify="space-between">
        <Text size="sm" c="dimmed">{t('sync.about')}</Text>
        <Button leftSection={<Plus size={16} />} onClick={() => setAdding(true)} disabled={s?.state !== 'online'}>{t('sync.add')}</Button>
      </Group>
      <Table highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={70}>{t('sync.letter')}</Table.Th>
            <Table.Th>{t('sync.laptopName')}</Table.Th>
            <Table.Th w={190}>{t('sync.seen')}</Table.Th>
            <Table.Th w={150}>{t('common.status')}</Table.Th>
            <Table.Th w={60} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {d?.rows.map((x) => (
            <Table.Tr key={x.id} style={{ opacity: x.blocked ? 0.5 : 1 }}>
              <Table.Td><span className="doc-no">{x.letter}</span></Table.Td>
              <Table.Td><Group gap={8} wrap="nowrap"><Laptop size={16} /><Text size="sm" fw={600}>{x.name}</Text>{x.me && <Badge size="xs" variant="light" color="gray">{t('sync.this')}</Badge>}</Group></Table.Td>
              <Table.Td className="num" c="dimmed">{x.me ? '—' : localTime(x.seen)}</Table.Td>
              <Table.Td>
                {x.blocked ? <Badge color="red" variant="light">{t('sync.isBlocked')}</Badge>
                  : x.behind > 0 && !x.me ? <Badge color="orange" variant="light">{t('sync.behind', { n: x.behind })}</Badge>
                  : <Badge color="teal" variant="light">{t('sync.upToDate')}</Badge>}
              </Table.Td>
              <Table.Td>
                {!x.blocked && (
                  <Menu>
                    <Menu.Target><ActionIcon variant="subtle" color="gray" aria-label={t('common.edit')}><Ellipsis size={16} /></ActionIcon></Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item leftSection={<Pencil size={14} />} onClick={() => { setNaming(x); setName(x.name) }}>{t('sync.rename')}</Menu.Item>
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
      {d?.online && (
        <div>
          <Group justify="space-between" mb={4}>
            <Text size="xs" c="dimmed">{t('sync.mailbox')}</Text>
            <Text size="xs" c="dimmed" className="num">{(d.used / 1e6).toFixed(1)} / {Math.round(d.limit / 1e6)} MB</Text>
          </Group>
          <Progress value={Math.max(pct, 0.5)} size={6} color={pct > 80 ? 'red' : undefined} />
        </div>
      )}
      <AddLaptop opened={adding} onClose={() => { setAdding(false); load() }} />
      <Modal opened={!!naming} onClose={() => setNaming(null)} title={t('sync.rename')} size="sm">
        <form onSubmit={(e) => { e.preventDefault(); if (naming) call('sync:rename', { id: naming.id, name }).then(() => { setNaming(null); load() }).catch(showError) }}>
          <Stack>
            <TextInput label={<L k="sync.laptopName" />} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} data-autofocus required />
            <Button type="submit" disabled={!name.trim()}>{t('common.save')}</Button>
          </Stack>
        </form>
      </Modal>
    </Stack>
  )
}

/** Shows the one-time code and waits until the other laptop has typed it and received the data. */
function AddLaptop({ opened, onClose }: { opened: boolean; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [o, setO] = useState<{ code: string; url: string } | null>(null)
  const [done, setDone] = useState<string | null>(null)
  useEffect(() => {
    if (!opened) return
    setO(null)
    setDone(null)
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const poll = (): void => {
      call<{ done: string | null }>('sync:offerState')
        .then((r) => {
          if (stop) return
          if (r.done) setDone(r.done)
          else timer = setTimeout(poll, 1500)
        })
        .catch((e) => { if (!stop) { showError(e); onClose() } })
    }
    call<{ code: string; url: string }>('sync:offer').then((r) => { if (!stop) { setO(r); poll() } }).catch((e) => { showError(e); onClose() })
    return () => {
      stop = true
      clearTimeout(timer)
      void call('sync:cancelOffer').catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened])
  const row = (label: string, value: string): JSX.Element => (
    <div>
      <Text size="sm" mb={4}>{label}</Text>
      <Group gap={6} wrap="nowrap">
        <div className="join-code">{value}</div>
        <ActionIcon variant="default" size={36} aria-label={t('sync.copy')} onClick={() => void navigator.clipboard.writeText(value).then(() => showOk(t('sync.copied')))}><Copy size={16} /></ActionIcon>
      </Group>
    </div>
  )
  return (
    <Modal opened={opened} onClose={onClose} title={t('sync.add')} closeOnClickOutside={false}>
      {done ? (
        <Stack>
          <Alert color="teal" variant="light" icon={<Laptop size={18} />}>{t('sync.added', { name: done })}</Alert>
          <Button onClick={onClose}>{t('common.close')}</Button>
        </Stack>
      ) : (
        <Stack>
          <Text size="sm">{t('sync.addSteps')}</Text>
          {row(t('sync.url'), o?.url ?? '…')}
          {row(t('sync.code'), o?.code ?? '…')}
          <Text size="xs" c="dimmed">{t('sync.codeHint')}</Text>
        </Stack>
      )}
    </Modal>
  )
}
