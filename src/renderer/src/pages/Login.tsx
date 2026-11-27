import { PreAuthFooter } from '../components/AppFooter'
import { L } from '../components/FieldLabel'
import { useState } from 'react'
import { Anchor, Button, Card, Center, Group, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core'
import { Lock as IconLock, Stethoscope as IconStethoscope } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { call, errorText, showOk } from '../api'
import { useSession } from '../session'
import { LangSwitch } from '../components/Layout'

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
    <Center h="100vh" p="sm" pb={52} bg="var(--mantine-color-gray-light)">
      <Stack align="center" gap={0} w="100%" mah="calc(100vh - 80px)">
      <Card shadow="md" radius="md" p="lg" w={420} maw="100%" mah="100%" style={{ overflowY: "auto" }}>
        <Group justify="space-between" mb="md">
          <Group gap="xs">
            <IconStethoscope size={30} color="var(--mantine-primary-color-filled)" />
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
              <Button type="submit" loading={busy} leftSection={<IconLock size={16} />}>
                {t('auth.login')}
              </Button>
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
              <Anchor size="sm" ta="center" onClick={() => { setMode('login'); setError(null) }}>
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
