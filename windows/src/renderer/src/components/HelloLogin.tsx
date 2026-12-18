import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Group, Modal, PasswordInput, Stack, Switch, Text } from '@mantine/core'
import { Fingerprint, ScanFace, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { HelloStatus } from '@shared/types'
import { ApiError, call, errorText, showError, showOk } from '../api'
import { useSession } from '../session'
import { IS_IOS } from './AppFooter'
import { L } from './FieldLabel'

export const HelloIcon = ({ kind, size = 16 }: { kind?: HelloStatus['kind']; size?: number }): JSX.Element =>
  kind === 'face' ? <ScanFace size={size} /> : <Fingerprint size={size} />

/** sessionStorage: who was logged in when the app locked itself for being idle. */
export const LOCKED = 'cm-locked-user'

/** What the device has and who uses it here; null while asking. */
export function useHello(active = true): [HelloStatus | null, () => Promise<void>] {
  const [s, setS] = useState<HelloStatus | null>(null)
  const load = useCallback(() => call<HelloStatus>('auth:helloStatus').then(setS).catch(() => setS({ kind: null, users: [] })), [])
  useEffect(() => {
    if (active) void load()
  }, [active, load])
  return [s, load]
}

export const usesHello = (s: HelloStatus | null, username: string): boolean =>
  !!s?.kind && s.users.some((u) => u.toLowerCase() === username.trim().toLowerCase())
/** The person closed the question: nothing to complain about. */
export const helloCancelled = (e: unknown): boolean => e instanceof ApiError && e.code === 'hello_cancelled'

/** Settings > Security: the switch shows at a glance whether it is on. Turning it on asks for the password first. */
export function HelloSwitch(): JSX.Element {
  const { t } = useTranslation()
  const { user } = useSession()
  const [s, reload] = useHello()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const on = usesHello(s, user?.username ?? '')
  const none = !!s && !s.kind
  const turnOff = async (): Promise<void> => {
    setBusy(true)
    try {
      await call('auth:helloDisable')
      showOk(t('hello.nowOff'))
    } catch (e) {
      showError(e)
    } finally {
      await reload()
      setBusy(false)
    }
  }
  return (
    <>
      <Group justify="space-between" wrap="nowrap" align="flex-start" gap="md">
        <Stack gap={4}>
          <Text fw={600}>{t('hello.title')}</Text>
          <Text size="sm" c="dimmed">{none ? t(IS_IOS ? 'hello.noneIos' : 'hello.none') : t('hello.hint')}</Text>
        </Stack>
        <Switch
          size="md"
          labelPosition="left"
          label={s ? t(on ? 'hello.on' : 'hello.off') : ''}
          aria-label={t('hello.title')}
          checked={on}
          disabled={!s || none || busy}
          onChange={(e) => (e.currentTarget.checked ? setOpen(true) : void turnOff())}
          style={{ flexShrink: 0 }}
        />
      </Group>
      <HelloModal opened={open} onClose={() => { setOpen(false); void reload() }} />
    </>
  )
}

/** Turn the fingerprint/face/PIN login on or off, for the logged-in user on this device. */
export function HelloModal({ opened, onClose }: { opened: boolean; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { user } = useSession()
  const [s, reload] = useHello(opened)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (opened) {
      setPw('')
      setError(null)
    }
  }, [opened])
  const on = usesHello(s, user?.username ?? '')
  const how = t(`hello.kind.${s?.kind ?? 'hello'}`)

  const run = async (fn: () => Promise<unknown>, done: string): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      setPw('')
      showOk(done)
      onClose()
    } catch (e) {
      if (!helloCancelled(e)) setError(errorText(e))
    } finally {
      setBusy(false)
      void reload()
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title={t('hello.title')}>
      {s && !s.kind ? (
        <Text size="sm">{t(IS_IOS ? 'hello.noneIos' : 'hello.none')}</Text>
      ) : on ? (
        <Stack>
          <Text size="sm">{t('hello.isOn', { how })}</Text>
          {error && <Text size="sm" c="red">{error}</Text>}
          <Group justify="flex-end">
            <Button variant="default" loading={busy} onClick={() => void run(() => call('auth:helloDisable'), t('hello.nowOff'))}>
              {t('hello.turnOff')}
            </Button>
          </Group>
        </Stack>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => call('auth:helloEnable', { password: pw, reason: t('hello.reasonOn') }), t('hello.nowOn'))
          }}
        >
          <Stack>
            <Text size="sm">{t('hello.explain', { how })}</Text>
            <Alert color="orange" icon={<TriangleAlert size={16} />}>{t('hello.warning')}</Alert>
            <PasswordInput label={<L k="hello.password" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} error={error} data-autofocus required />
            <Group justify="flex-end">
              <Button type="submit" loading={busy} disabled={!pw || !s} leftSection={<HelloIcon kind={s?.kind} />}>
                {t('hello.turnOn')}
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  )
}
