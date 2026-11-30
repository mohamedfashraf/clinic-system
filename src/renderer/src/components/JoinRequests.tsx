import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Group, Loader, Modal, PasswordInput, Stack, Switch, Text } from '@mantine/core'
import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SyncAsk, User } from '@shared/types'
import { call, showError, showOk } from '../api'
import { L } from './FieldLabel'

export const spaced = (n: string): string => n.replace(/(\d{2})(?=\d)/g, '$1 ')

/** Who may log in on a PC: everyone, or the ticked people. */
export function WhoPicker({ users, value, onChange }: { users: User[]; value: number[] | null; onChange: (v: number[] | null) => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Stack gap={8}>
      <Switch label={<L k="sync.everyone" />} checked={value === null} onChange={(e) => onChange(e.currentTarget.checked ? null : [])} />
      {value !== null && (
        <Checkbox.Group value={value.map(String)} onChange={(v) => onChange(v.map(Number))}>
          <div className="page-picks">
            {users.filter((u) => u.active).map((u) => <Checkbox key={u.id} value={String(u.id)} label={`${u.display_name} (${u.username})`} />)}
          </div>
        </Checkbox.Group>
      )}
    </Stack>
  )
}

/** On an admin's PC: somebody asks to join. Compare the number, choose who may log in there, approve or refuse. */
export function JoinRequests(): JSX.Element | null {
  const { t } = useTranslation()
  const [ask, setAsk] = useState<SyncAsk | null>(null)
  const [who, setWho] = useState<{ name: string; username: string; number: string } | null>(null)
  const [step, setStep] = useState<'new' | 'review' | 'busy'>('new')
  const [users, setUsers] = useState<User[]>([])
  const [allowed, setAllowed] = useState<number[] | null>([])
  const [pw, setPw] = useState('')
  const [later, setLater] = useState<string[]>([])

  const load = useCallback(() => {
    call<SyncAsk[]>('sync:asks').then((rows) => setAsk((cur) => {
      const still = rows.find((r) => r.id === cur?.id)
      return still ?? rows.find((r) => !later.includes(r.id)) ?? null
    })).catch(() => {})
  }, [later])
  useEffect(() => {
    load()
    const off = window.api.on('data:changed', (d) => (d as { channel?: string })?.channel === 'sync:join' && load())
    const h = setInterval(load, 60_000)
    return () => { off(); clearInterval(h) }
  }, [load])

  useEffect(() => {
    setWho(null)
    setStep('new')
    setPw('')
  }, [ask?.id])

  // The new PC shows its keys a moment after we started to look.
  useEffect(() => {
    if (step !== 'review' || !ask || who) return
    let stop = false
    const get = (): void => {
      call<{ name: string; username: string; number: string } | null>('sync:review', ask.id)
        .then(async (r) => {
          if (stop) return
          if (!r) return void setTimeout(get, 1200)
          const list = await call<User[]>('users:list')
          setUsers(list)
          const u = list.find((x) => x.active && x.username.toLowerCase() === r.username.toLowerCase())
          setAllowed(u ? [u.id] : [])
          setWho(r)
        })
        .catch((e) => { if (!stop) { showError(e); setAsk(null) } })
    }
    get()
    return () => { stop = true }
  }, [step, ask, who])

  if (!ask) return null
  const close = (): void => { setLater((l) => [...l, ask.id]); setAsk(null) }
  const deny = (): void => { call('sync:deny', ask.id).then(() => showOk(t('sync.denied'))).catch(showError); close() }
  const known = who && users.some((u) => u.active && u.username.toLowerCase() === who.username.toLowerCase())
  return (
    <Modal opened onClose={close} title={t('sync.askTitle')} closeOnClickOutside={false}>
      {step === 'new' ? (
        <Stack>
          <Text size="sm">{t('sync.askText')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={deny}>{t('sync.refuse')}</Button>
            <Button onClick={() => setStep('review')}>{t('sync.look')}</Button>
          </Group>
        </Stack>
      ) : !who ? (
        <Group justify="center" py="lg"><Loader size="sm" /></Group>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setStep('busy')
            call<string>('sync:approve', { id: ask.id, users: allowed, password: pw })
              .then((name) => { showOk(t('sync.added', { name })); setAsk(null) })
              .catch((err) => { showError(err); setStep('review') })
          }}
        >
          <Stack>
            <Text size="sm">{t('sync.askWho', { username: who.username, name: who.name })}</Text>
            <div>
              <div className="join-number" aria-label={t('sync.number')}>{spaced(who.number)}</div>
              <Text size="xs" c="dimmed" ta="center" mt={6}>{t('sync.compare')}</Text>
            </div>
            {!known && <Alert color="orange" variant="light" icon={<TriangleAlert size={18} />}>{t('sync.unknownUser', { username: who.username })}</Alert>}
            <div>
              <Text size="sm" mb={6}><L k="sync.who" /></Text>
              <WhoPicker users={users} value={allowed} onChange={setAllowed} />
            </div>
            <Alert color="gray" variant="light" p="xs"><Text size="xs">{t('sync.holdsAll')}</Text></Alert>
            <PasswordInput label={<L k="settings.yourPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
            <Group justify="flex-end">
              <Button variant="default" color="red" onClick={deny} disabled={step === 'busy'}>{t('sync.refuse')}</Button>
              <Button type="submit" loading={step === 'busy'} disabled={!pw || (allowed !== null && allowed.length === 0)}>{t('sync.approve')}</Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  )
}
