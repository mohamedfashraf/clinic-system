import { PreAuthFooter } from '../components/AppFooter'
import { Swap } from '../components/Swap'
import { L } from '../components/FieldLabel'
import { useEffect, useRef, useState } from 'react'
import { Anchor, Button, Card, Center, CopyButton, Group, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core'
import { Check, Copy, Lock as IconLock } from 'lucide-react'
import { Logo } from '../components/Logo'
import { useTranslation } from 'react-i18next'
import { call, errorText, showOk } from '../api'
import { useSession } from '../session'
import { LangSwitch } from '../components/Layout'
import { helloCancelled, HelloIcon, LOCKED, useHello, usesHello } from '../components/HelloLogin'

export default function Login(): JSX.Element {
  const { t } = useTranslation()
  const { refresh, lastUsername } = useSession()
  const [mode, setMode] = useState<'login' | 'recover'>('login')
  const [username, setUsername] = useState(lastUsername)
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Last resort: a request code the clinic sends to the developer (see src/main/devkey.ts).
  const [devRequest, setDevRequest] = useState<string | null>(null)

  // Fingerprint, face or PIN, for who turned it on here. After a restart the last one who used it is filled in.
  const [hello, reloadHello] = useHello()
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    if (hello?.kind && hello.users.length) setUsername((u) => u || hello.users[0])
  }, [hello])
  const withHello = async (who = username): Promise<void> => {
    setAsking(true)
    setError(null)
    try {
      await call('auth:helloLogin', { username: who, reason: t('hello.reasonLogin') })
      await refresh()
    } catch (e) {
      if (!helloCancelled(e)) {
        setError(errorText(e))
        await reloadHello()
      }
    } finally {
      setAsking(false)
    }
  }

  // The app locked itself while someone was away: the fingerprint question opens as soon as they are back
  // (a key, a touch or the mouse), not while nobody is there. Cancel leaves the password box as usual.
  const locked = useRef(sessionStorage.getItem(LOCKED))
  useEffect(() => {
    const who = locked.current
    if (!who || !hello) return
    locked.current = null
    sessionStorage.removeItem(LOCKED)
    if (!usesHello(hello, who)) return
    setUsername(who)
    const since = Date.now()
    const events = ['pointermove', 'pointerdown', 'keydown', 'touchstart']
    const back = (): void => {
      // Screens redrawing under a still mouse also send a move at first.
      if (Date.now() - since < 1500 || document.visibilityState !== 'visible') return
      stop()
      void withHello(who)
    }
    const stop = (): void => events.forEach((e) => window.removeEventListener(e, back))
    events.forEach((e) => window.addEventListener(e, back, { passive: true }))
    return stop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hello])

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      if (mode === 'login') {
        await call('auth:login', { username, password })
      } else {
        await call('auth:recover', { code, username, password })
        showOk(t('auth.passwordChanged'))
      }
      await refresh()
    } catch (e) {
      setError(errorText(e))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Center h="100vh" p="sm" pb={52} bg="var(--mantine-color-gray-light)" className="auth-screen">
      <Stack align="center" gap={0} w="100%" mah="calc(100vh - 80px)">
      <Card shadow="md" radius="sm" p="lg" w={420} className="auth-card" maw="100%" mah="100%" style={{ overflowY: "auto" }}>
        <Group justify="space-between" mb="md" className="auth-head">
          <Group gap="xs">
            <Logo />
            <Title order={3}>{t('app.name')}</Title>
          </Group>
          <LangSwitch />
        </Group>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {mode === 'login' ? (
            <Stack>
              <Text c="dimmed">{t('auth.welcome')}</Text>
              <TextInput label={<L k="auth.username" />} value={username} onChange={(e) => setUsername(e.currentTarget.value)} autoFocus={!lastUsername} required classNames={{ input: 'ltr' }} />
              <PasswordInput label={<L k="auth.password" />} value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoFocus={!!lastUsername} required />
              {error && <Text c="red" size="sm">{error}</Text>}
              <Button type="submit" loading={busy} disabled={asking} leftSection={<IconLock size={16} />}>
                {t('auth.login')}
              </Button>
              {usesHello(hello, username) && (
                <Button variant="default" className="hello-login" loading={asking} disabled={busy} leftSection={<HelloIcon kind={hello?.kind} size={18} />} onClick={() => void withHello()}>
                  {t('hello.login', { how: t(`hello.kind.${hello?.kind}`) })}
                </Button>
              )}
              <Anchor size="sm" ta="center" onClick={() => { setMode('recover'); setError(null); setPassword('') }}>
                {t('auth.forgot')}
              </Anchor>
            </Stack>
          ) : (
            <Stack>
              <Text fw={600}>{t('auth.recoverTitle')}</Text>
              <Text size="sm" c="dimmed">{t('auth.recoverHint')}</Text>
              <TextInput
                label={<L k="auth.recoveryCode" />}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                value={code}
                onChange={(e) => setCode(e.currentTarget.value.toUpperCase())}
                classNames={{ input: 'ltr' }}
                styles={{ input: { fontFamily: 'Consolas, monospace', letterSpacing: 1 } }}
                required
              />
              <TextInput label={<L k="auth.username" />} value={username} onChange={(e) => setUsername(e.currentTarget.value)} required classNames={{ input: 'ltr' }} />
              <PasswordInput label={<L k="auth.newPassword" />} description={t('auth.weakPassword')} value={password} onChange={(e) => setPassword(e.currentTarget.value)} required />
              <PasswordInput
                label={<L k="auth.confirmPassword" />}
                value={pw2}
                onChange={(e) => setPw2(e.currentTarget.value)}
                error={pw2 && pw2 !== password ? t('auth.passwordsDontMatch') : undefined}
                required
              />
              {error && <Text c="red" size="sm">{error}</Text>}
              <Button type="submit" loading={busy} disabled={password.length < 8 || password !== pw2}>
                {t('auth.reset')}
              </Button>
              {devRequest === null ? (
                <Anchor
                  size="xs"
                  c="dimmed"
                  ta="center"
                  onClick={() => call<string | null>('auth:developerRequest').then((r) => setDevRequest(r ?? '')).catch(() => setDevRequest(''))}
                >
                  {t('auth.askDeveloper')}
                </Anchor>
              ) : (
                <Card withBorder padding="sm" bg="var(--mantine-color-gray-light)">
                  <Stack gap={6}>
                    <Text size="sm" fw={600}>{t('auth.devTitle')}</Text>
                    <Text size="xs" c="dimmed">{devRequest ? t('auth.devHint') : t('auth.devUnavailable')}</Text>
                    {devRequest && (
                      <>
                        <Text size="xs" className="ltr" style={{ fontFamily: 'Consolas, monospace', wordBreak: 'break-all', maxHeight: 90, overflowY: 'auto' }}>
                          {devRequest}
                        </Text>
                        <CopyButton value={devRequest}>
                          {({ copied, copy }) => (
                            <Button size="xs" variant="default" leftSection={<Swap k={copied}>{copied ? <Check size={14} /> : <Copy size={14} />}</Swap>} onClick={copy}>
                              {copied ? t('common.copied') : t('auth.copyRequest')}
                            </Button>
                          )}
                        </CopyButton>
                      </>
                    )}
                  </Stack>
                </Card>
              )}
              <Anchor size="sm" ta="center" onClick={() => { setMode('login'); setError(null); setDevRequest(null) }}>
                {t('auth.backToLogin')}
              </Anchor>
            </Stack>
          )}
        </form>
      </Card>
      </Stack>
      <PreAuthFooter />
    </Center>
  )
}
