import { useState } from 'react'
import { Alert, Anchor, Button, Card, Center, Checkbox, Group, PasswordInput, Stack, Stepper, Text, TextInput, Title } from '@mantine/core'
import { IconDatabaseImport, IconStethoscope } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { BackupHeader, Lang } from '@shared/types'
import { call, showError } from '../api'
import { setLang } from '../i18n'
import { useSession } from '../session'
import { RecoveryCodeBox } from '../components/common'
import { LangSwitch } from '../components/Layout'

export default function Setup(): JSX.Element {
  const { t, i18n } = useTranslation()
  const { refresh } = useSession()
  const [step, setStep] = useState(0)
  const [mode, setMode] = useState<'new' | 'restore'>('new')
  const [clinicName, setClinicName] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [saved, setSaved] = useState(false)
  const [backup, setBackup] = useState<{ file: string; header: BackupHeader } | null>(null)
  const [exportPw, setExportPw] = useState('')

  const pwOk = pw.length >= 8 && pw === pw2

  const create = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await call<{ recoveryCode: string }>('auth:setup', {
        clinicName,
        username,
        displayName,
        password: pw,
        language: i18n.language as Lang
      })
      setCode(r.recoveryCode)
      setStep(2)
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }

  const restore = async (): Promise<void> => {
    if (!backup) return
    setBusy(true)
    try {
      const r = await call<{ recoveryCode: string }>('backup:restoreFresh', {
        file: backup.file,
        exportPassword: exportPw,
        username,
        password: pw
      })
      setCode(r.recoveryCode)
      setClinicName(backup.header.clinicName)
      setStep(2)
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }

  const finish = async (): Promise<void> => {
    if (mode === 'restore') {
      try {
        await call('auth:login', { username, password: pw })
      } catch (e) {
        showError(e)
      }
    }
    await refresh()
  }

  return (
    <Center mih="100vh" p="md" bg="var(--mantine-color-gray-light)">
      <Card shadow="md" radius="lg" p="xl" w={640}>
        <Group justify="space-between" mb="lg">
          <Group>
            <IconStethoscope size={34} color="var(--mantine-primary-color-filled)" />
            <div>
              <Title order={3}>{t('setup.title')}</Title>
              <Text c="dimmed" size="sm">
                {t('setup.subtitle')}
              </Text>
            </div>
          </Group>
          <LangSwitch />
        </Group>

        <Stepper active={step} size="sm" allowNextStepsSelect={false}>
          <Stepper.Step label={t('setup.stepLanguage')}>
            <Stack mt="md">
              <Group grow>
                <Button variant={i18n.language === 'ar' ? 'filled' : 'default'} onClick={() => setLang('ar')}>
                  العربية
                </Button>
                <Button variant={i18n.language === 'en' ? 'filled' : 'default'} onClick={() => setLang('en')}>
                  English
                </Button>
              </Group>
              <Group justify="space-between">
                <Anchor size="sm" onClick={() => { setMode('restore'); setStep(1) }}>
                  {t('setup.restoreInstead')}
                </Anchor>
                <Button onClick={() => { setMode('new'); setStep(1) }}>{t('common.next')}</Button>
              </Group>
            </Stack>
          </Stepper.Step>

          <Stepper.Step label={mode === 'new' ? t('setup.stepAdmin') : t('setup.restoreTitle')}>
            {mode === 'new' ? (
              <form onSubmit={(e) => { e.preventDefault(); void create() }}>
                <Stack mt="md">
                  <TextInput label={t('setup.clinicName')} value={clinicName} onChange={(e) => setClinicName(e.currentTarget.value)} required />
                  <TextInput label={t('setup.displayName')} value={displayName} onChange={(e) => setDisplayName(e.currentTarget.value)} required />
                  <TextInput label={t('auth.username')} value={username} onChange={(e) => setUsername(e.currentTarget.value)} required className="ltr" />
                  <PasswordInput label={t('auth.password')} description={t('auth.weakPassword')} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
                  <PasswordInput
                    label={t('auth.confirmPassword')}
                    value={pw2}
                    onChange={(e) => setPw2(e.currentTarget.value)}
                    error={pw2 && pw !== pw2 ? t('auth.passwordsDontMatch') : undefined}
                    required
                  />
                  <Group justify="space-between">
                    <Button variant="default" onClick={() => setStep(0)}>{t('common.back')}</Button>
                    <Button type="submit" loading={busy} disabled={!pwOk || !username || !clinicName}>
                      {t('setup.createAccount')}
                    </Button>
                  </Group>
                </Stack>
              </form>
            ) : (
              <Stack mt="md">
                <Text size="sm">{t('setup.restoreHint')}</Text>
                <Button
                  variant="light"
                  leftSection={<IconDatabaseImport size={18} />}
                  onClick={async () => {
                    try {
                      const r = await call<{ file: string; header: BackupHeader } | null>('backup:pickFile')
                      if (r) setBackup(r)
                    } catch (e) {
                      showError(e)
                    }
                  }}
                >
                  {t('setup.chooseFile')}
                </Button>
                {backup && (
                  <Alert color="dark">
                    <Text size="sm" fw={600}>{backup.header.clinicName}</Text>
                    <Text size="sm">
                      {backup.header.createdAt} · {t('patients.title')}: {backup.header.counts.patients} · {t('nav.invoices')}:{' '}
                      {backup.header.counts.invoices} · {t('inventory.products')}: {backup.header.counts.products}
                    </Text>
                  </Alert>
                )}
                <PasswordInput label={t('settings.exportPassword')} value={exportPw} onChange={(e) => setExportPw(e.currentTarget.value)} />
                <TextInput label={t('auth.username')} value={username} onChange={(e) => setUsername(e.currentTarget.value)} className="ltr" />
                <PasswordInput label={t('auth.newPassword')} description={t('auth.weakPassword')} value={pw} onChange={(e) => setPw(e.currentTarget.value)} />
                <PasswordInput
                  label={t('auth.confirmPassword')}
                  value={pw2}
                  onChange={(e) => setPw2(e.currentTarget.value)}
                  error={pw2 && pw !== pw2 ? t('auth.passwordsDontMatch') : undefined}
                />
                <Group justify="space-between">
                  <Button variant="default" onClick={() => setStep(0)}>{t('common.back')}</Button>
                  <Button loading={busy} disabled={!backup || !exportPw || !username || !pwOk} onClick={() => void restore()}>
                    {t('setup.restore')}
                  </Button>
                </Group>
              </Stack>
            )}
          </Stepper.Step>

          <Stepper.Step label={t('setup.stepRecovery')}>
            <Stack mt="md">
              <RecoveryCodeBox code={code} clinic={clinicName} />
              <Checkbox label={t('setup.savedIt')} checked={saved} onChange={(e) => setSaved(e.currentTarget.checked)} />
              <Button disabled={!saved} onClick={() => void finish()}>
                {t('setup.finish')}
              </Button>
            </Stack>
          </Stepper.Step>
        </Stepper>
      </Card>
    </Center>
  )
}
