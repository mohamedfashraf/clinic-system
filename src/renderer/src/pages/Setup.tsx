import { PreAuthFooter } from '../components/AppFooter'
import { L } from '../components/FieldLabel'
import { useEffect, useState } from 'react'
import { Alert, Anchor, Button, Card, Center, Checkbox, Group, Loader, PasswordInput, SimpleGrid, Stack, Stepper, Text, TextInput, Title } from '@mantine/core'
import { ArchiveRestore as IconDatabaseImport, Stethoscope as IconStethoscope } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { BackupHeader, Lang, SyncJoining } from '@shared/types'
import { call, showError, showOk } from '../api'
import { setLang } from '../i18n'
import { useSession } from '../session'
import { RecoveryCodeBox } from '../components/common'
import { spaced } from '../components/JoinRequests'
import { LangSwitch } from '../components/Layout'

/** An exported file (own password), or a daily backup (the passwords it had). */
type Picked = { file: string; header: BackupHeader; daily?: undefined } | { file: string; daily: true; date: string }

export default function Setup(): JSX.Element {
  const { t, i18n } = useTranslation()
  const { refresh } = useSession()
  const [step, setStep] = useState(0)
  const [mode, setMode] = useState<'new' | 'restore' | 'join'>('new')
  const [clinicName, setClinicName] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [saved, setSaved] = useState(false)
  const [backup, setBackup] = useState<Picked | null>(null)
  const [exportPw, setExportPw] = useState('')

  const [link, setLink] = useState('')
  const [prog, setProg] = useState<SyncJoining | null>(null)
  // Which step the joining is at, and the number to compare.
  useEffect(() => {
    if (!busy || mode !== 'join') return setProg(null)
    const h = setInterval(() => void call<SyncJoining | null>('sync:joining').then(setProg).catch(() => {}), 500)
    return () => clearInterval(h)
  }, [busy, mode])
  const [laptop, setLaptop] = useState('')
  const join = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await call<{ clinicName: string }>('sync:join', { link, username, name: laptop })
      showOk(t('sync.joined', { name: r.clinicName }))
      await refresh()
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }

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
      if (backup.daily) {
        const r = await call<{ byCode: boolean; missingPhotos: number }>('backup:restoreDailyFresh', { file: backup.file, username, password: pw })
        // With the recovery code the next step is the login screen: "Forgot password".
        if (!r.byCode) await call('auth:login', { username, password: pw }).catch(showError)
        showOk(t('setup.dailyDone'))
        if (r.missingPhotos > 0) showError(new Error(t('backups.missingPhotos', { n: r.missingPhotos })))
        await refresh()
        return
      }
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
    <Center h="100vh" p="sm" pb={52} bg="var(--mantine-color-gray-light)">
      <Stack align="center" gap={0} w="100%" mah="calc(100vh - 80px)">
      {/* Compact card that always fits the window; scrolls inside only on very small screens. */}
      <Card shadow="md" radius="sm" p="lg" w={680} maw="100%" mah="100%" style={{ overflowY: "auto" }}>
        <Group justify="space-between" mb="sm" wrap="nowrap">
          <Group>
            <IconStethoscope size={28} color="var(--mantine-primary-color-filled)" />
            <div>
              <Title order={4}>{t('setup.title')}</Title>
              <Text c="dimmed" size="xs">
                {t('setup.subtitle')}
              </Text>
            </div>
          </Group>
          <LangSwitch />
        </Group>

        <Stepper active={step} size="xs" allowNextStepsSelect={false}>
          <Stepper.Step label={t('setup.stepLanguage')}>
            <Stack mt="sm" gap="sm">
              <Group grow>
                <Button variant={i18n.language === 'ar' ? 'filled' : 'default'} onClick={() => setLang('ar')}>
                  العربية
                </Button>
                <Button variant={i18n.language === 'en' ? 'filled' : 'default'} onClick={() => setLang('en')}>
                  English
                </Button>
              </Group>
              <Group justify="space-between">
                <Stack gap={6}>
                  <Anchor size="sm" component="button" type="button" ta="start" onClick={() => { setMode('join'); setStep(1) }}>{t('sync.joinInstead')}</Anchor>
                  <Anchor size="sm" component="button" type="button" ta="start" onClick={() => { setMode('restore'); setStep(1) }}>{t('setup.restoreInstead')}</Anchor>
                </Stack>
                <Button onClick={() => { setMode('new'); setStep(1) }}>{t('common.next')}</Button>
              </Group>
            </Stack>
          </Stepper.Step>

          <Stepper.Step label={mode === 'new' ? t('setup.stepAdmin') : mode === 'join' ? t('sync.joinTitle') : t('setup.restoreTitle')}>
            {mode === 'join' ? (
              <form onSubmit={(e) => { e.preventDefault(); void join() }}>
                <Stack mt="sm" gap="sm">
                  <Text size="sm">{t('sync.joinHint')}</Text>
                  {!busy && <>
                  <TextInput label={<L k="sync.link" />} placeholder="clinic-sync.example.workers.dev/j/…" value={link} onChange={(e) => setLink(e.currentTarget.value)} classNames={{ input: 'ltr' }} required />
                  <TextInput label={<L k="auth.username" />} value={username} onChange={(e) => setUsername(e.currentTarget.value)} classNames={{ input: 'ltr' }} required />
                  <TextInput label={<L k="sync.laptopName" />} value={laptop} onChange={(e) => setLaptop(e.currentTarget.value)} maxLength={40} required />
                  </>}
                  {busy && (
                    <Stack gap="sm" align="center" py="sm">
                      {prog?.step === 'number' && prog.number ? (
                        <>
                          <div className="join-number" aria-label={t('sync.number')}>{spaced(prog.number)}</div>
                          <Text size="sm" ta="center">{t('sync.tellNumber')}</Text>
                        </>
                      ) : (
                        <>
                          <Loader size="sm" />
                          <Text size="sm" c="dimmed" ta="center">{t(prog?.step === 'downloading' ? 'sync.downloading' : 'sync.waitingAdmin')}</Text>
                        </>
                      )}
                    </Stack>
                  )}
                  <Group justify="space-between" mt={4}>
                    <Button variant="default" onClick={() => { if (busy) void call('sync:cancelJoin').catch(() => {}); else setStep(0) }} disabled={prog?.step === 'downloading'}>{t(busy ? 'common.cancel' : 'common.back')}</Button>
                    <Button type="submit" loading={busy} disabled={!link.trim() || !username.trim() || !laptop.trim()}>{t('sync.join')}</Button>
                  </Group>
                </Stack>
              </form>
            ) : mode === 'new' ? (
              <form onSubmit={(e) => { e.preventDefault(); void create() }}>
                <Stack mt="sm" gap="sm">
                  <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="sm">
                  <TextInput label={<L k="setup.clinicName" />} value={clinicName} onChange={(e) => setClinicName(e.currentTarget.value)} required data-autofocus />
                  <TextInput label={<L k="setup.displayName" />} value={displayName} onChange={(e) => setDisplayName(e.currentTarget.value)} required />
                  <TextInput label={<L k="auth.username" />} value={username} onChange={(e) => setUsername(e.currentTarget.value)} required classNames={{ input: 'ltr' }} style={{ gridColumn: "1 / -1" }} />
                  <PasswordInput label={<L k="auth.password" />} placeholder={t('auth.weakPassword')} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
                  <PasswordInput
                    label={<L k="auth.confirmPassword" />}
                    value={pw2}
                    onChange={(e) => setPw2(e.currentTarget.value)}
                    error={pw2 && pw !== pw2 ? t('auth.passwordsDontMatch') : undefined}
                    required
                  />
                  </SimpleGrid>
                  <Group justify="space-between" mt={4}>
                    <Button variant="default" onClick={() => setStep(0)}>{t('common.back')}</Button>
                    <Button type="submit" loading={busy} disabled={!pwOk || !username || !clinicName}>
                      {t('setup.createAccount')}
                    </Button>
                  </Group>
                </Stack>
              </form>
            ) : (
              <Stack mt="sm" gap="sm">
                <Text size="sm">{t('setup.restoreHint')}</Text>
                <Button
                  variant="light"
                  leftSection={<IconDatabaseImport size={18} />}
                  onClick={async () => {
                    try {
                      const r = await call<Picked | null>('backup:pickFile')
                      if (r) setBackup(r)
                    } catch (e) {
                      showError(e)
                    }
                  }}
                >
                  {t('setup.chooseFile')}
                </Button>
                {backup?.daily && (
                  <Alert color="dark">
                    <Text size="sm" fw={600} className="ltr">{backup.file.split(/[\\/]/).pop()}</Text>
                    <Text size="sm">{t('setup.dailyHint')}</Text>
                  </Alert>
                )}
                {backup && !backup.daily && (
                  <Alert color="dark">
                    <Text size="sm" fw={600}>{backup.header.clinicName}</Text>
                    <Text size="sm">
                      {backup.header.createdAt} · {t('patients.title')}: {backup.header.counts.patients} · {t('nav.invoices')}:{' '}
                      {backup.header.counts.invoices} · {t('inventory.products')}: {backup.header.counts.products}
                    </Text>
                  </Alert>
                )}
                {backup?.daily ? (
                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="sm">
                  <TextInput label={<L k="auth.username" />} value={username} onChange={(e) => setUsername(e.currentTarget.value)} classNames={{ input: 'ltr' }} />
                  <PasswordInput label={<L k="setup.oldPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} />
                </SimpleGrid>
                ) : (
                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="sm">
                  <PasswordInput label={<L k="settings.exportPassword" />} value={exportPw} onChange={(e) => setExportPw(e.currentTarget.value)} />
                  <TextInput label={<L k="auth.username" />} value={username} onChange={(e) => setUsername(e.currentTarget.value)} classNames={{ input: 'ltr' }} />
                  <PasswordInput label={<L k="auth.newPassword" />} placeholder={t('auth.weakPassword')} value={pw} onChange={(e) => setPw(e.currentTarget.value)} />
                  <PasswordInput
                    label={<L k="auth.confirmPassword" />}
                    value={pw2}
                    onChange={(e) => setPw2(e.currentTarget.value)}
                    error={pw2 && pw !== pw2 ? t('auth.passwordsDontMatch') : undefined}
                  />
                </SimpleGrid>
                )}
                <Group justify="space-between" mt={4}>
                  <Button variant="default" onClick={() => setStep(0)}>{t('common.back')}</Button>
                  <Button loading={busy} disabled={backup?.daily ? !pw : !backup || !exportPw || !username || !pwOk} onClick={() => void restore()}>
                    {t('setup.restore')}
                  </Button>
                </Group>
              </Stack>
            )}
          </Stepper.Step>

          <Stepper.Step label={t('setup.stepRecovery')}>
            <Stack mt="sm" gap="sm">
              <RecoveryCodeBox code={code} clinic={clinicName} />
              <Checkbox label={<L k="setup.savedIt" />} checked={saved} onChange={(e) => setSaved(e.currentTarget.checked)} />
              <Button disabled={!saved} onClick={() => void finish()}>
                {t('setup.finish')}
              </Button>
            </Stack>
          </Stepper.Step>
        </Stepper>
      </Card>
      </Stack>
      <PreAuthFooter />
    </Center>
  )
}
