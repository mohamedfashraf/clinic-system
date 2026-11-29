import { ListSkeleton, PageLoader } from '../components/Loading'
import { AUTHOR, UpdateCheck } from '../components/AppFooter'
import { OkText } from '../components/OkText'
import { L } from '../components/FieldLabel'
import { useEffect, useState, type ReactNode } from 'react'
import { UnstyledButton } from '@mantine/core'
import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  Menu,
  Modal,
  NumberInput,
  PasswordInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
  Anchor,
  ThemeIcon
} from '@mantine/core'
import { Hospital as IconBuildingHospital, CloudDownload as IconCloudDownload, DatabaseBackup as IconDatabaseExport, ArchiveRestore as IconDatabaseImport, Ellipsis as IconDots, FileSpreadsheet as IconFileSpreadsheet, Folder as IconFolder, History as IconHistory, Info as IconInfoCircle, Mail as IconMail, Receipt as IconReceipt, RefreshCw as IconRefresh, ShieldCheck as IconShieldLock, UserPlus as IconUserPlus, Users as IconUsers, Github as IconGithub, ImagePlus as IconImagePlus, Plus as IconPlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AuditEntry, AutoBackup, BackupHeader, Role, Settings, UpdaterStatus, User } from '@shared/types'
import { call, showError, showOk } from '../api'
import { useSession, type PublicSettings } from '../session'
import { askPassword, confirmAction, RecoveryCodeBox } from '../components/common'

type Patch = (p: Partial<Settings>) => void

function SaveBar({ dirty, onSave }: { dirty: boolean; onSave: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Group justify="flex-end" pt="md" className="save-bar">
      <Button onClick={onSave} disabled={!dirty}>{t('common.save')}</Button>
    </Group>
  )
}

function ClinicTab({ s, patch }: { s: PublicSettings; patch: Patch }): JSX.Element {
  const { t, i18n } = useTranslation()
  const pickLogo = async (): Promise<void> => {
    try {
      const logo = await call<string | null>('settings:chooseLogo')
      if (logo) patch({ clinicLogo: logo })
    } catch (e) {
      showError(e)
    }
  }
  return (
    <div className="clinic-tab">
      <div className="fields">
        <TextInput label={<L k="settings.clinicName" />} value={s.clinicName} onChange={(e) => patch({ clinicName: e.currentTarget.value })} />
        <TextInput label={<L k="settings.clinicNameAr" />} value={s.clinicNameAr} onChange={(e) => patch({ clinicNameAr: e.currentTarget.value })} dir="rtl" />
        <TextInput label={<L k="settings.address" />} value={s.clinicAddress} onChange={(e) => patch({ clinicAddress: e.currentTarget.value })} />
        <TextInput label={<L k="settings.phone" />} value={s.clinicPhone} onChange={(e) => patch({ clinicPhone: e.currentTarget.value })} classNames={{ input: 'ltr' }} />
        <Select
          label={<L k="settings.currency" />}
          data={['EGP', 'SAR', 'AED', 'KWD', 'QAR', 'JOD', 'USD', 'EUR']}
          value={s.currency}
          onChange={(v) => patch({ currency: v ?? 'EGP' })}
          allowDeselect={false}
        />
        <TextInput label={<L k="settings.countryCode" />} value={s.countryCode} onChange={(e) => patch({ countryCode: e.currentTarget.value.replace(/\D/g, '') })} classNames={{ wrapper: 'ltr', input: 'ltr' }} styles={{ input: { textAlign: 'left' } }} leftSection="+" />
      </div>
      <aside>
        <div>
          <L k="settings.logo" />
          <div className="logo-box">
            <UnstyledButton className="logo-pick" onClick={pickLogo} aria-label={t('settings.chooseLogo')}>
              {s.clinicLogo ? <img src={s.clinicLogo} alt="" /> : <IconImagePlus size={26} strokeWidth={1.4} />}
            </UnstyledButton>
            <Stack gap={8} align="flex-start" style={{ flex: 1 }}>
              <Text size="xs" c="dimmed">{t('settings.logoHint')}</Text>
              <Group gap={6}>
                <Button size="xs" variant="default" onClick={pickLogo}>{s.clinicLogo ? t('settings.changeLogo') : t('settings.chooseLogo')}</Button>
                {s.clinicLogo && <Button size="xs" variant="subtle" color="red" onClick={() => patch({ clinicLogo: null })}>{t('settings.removeLogo')}</Button>}
              </Group>
            </Stack>
          </div>
        </div>
        <div className="paper-col">
          <Text size="sm" mb={4}>{t('settings.receiptPreview')}</Text>
          {/* Same top part as the printed receipt (receipts/template.ts), updated while typing. */}
          <div className="paper" aria-hidden>
            <div className="paper-top">
              {s.clinicLogo && <img src={s.clinicLogo} alt="" />}
              <div style={{ minWidth: 0 }}>
                <b>{(i18n.language === 'ar' ? s.clinicNameAr || s.clinicName : s.clinicName || s.clinicNameAr) || t('settings.clinic')}</b>
                <small>{s.clinicAddress}{s.clinicAddress && s.clinicPhone ? ' · ' : ''}<bdi>{s.clinicPhone}</bdi></small>
              </div>
            </div>
            {[70, 100, 100, 55, 40].map((w, i) => <i key={i} style={{ width: w + '%' }} />)}
          </div>
        </div>
      </aside>
    </div>
  )
}

function DirPicker({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Group align="flex-end" wrap="nowrap">
      <TextInput label={label} description={hint} value={value} readOnly style={{ flex: 1 }} classNames={{ input: 'ltr' }} />
      <Button
        variant="default"
        leftSection={<IconFolder size={16} />}
        onClick={async () => {
          const d = await call<string | null>('settings:chooseDir', { title: label }).catch(showError)
          if (d) onChange(d)
        }}
      >
        {t('settings.choose')}
      </Button>
    </Group>
  )
}

/** Which printer receipts go to, and whether to skip the print dialog (one-click printing). */
function PrinterSettings({ s, patch }: { s: PublicSettings; patch: Patch }): JSX.Element {
  const { t } = useTranslation()
  const [printers, setPrinters] = useState<{ name: string; displayName: string; isDefault: boolean }[]>([])
  useEffect(() => {
    call<{ name: string; displayName: string; isDefault: boolean }[]>('printers:list').then(setPrinters).catch(() => {})
  }, [])
  return (
    <SimpleGrid cols={2}>
      <Select
        label={<L k="settings.printer" />}
        placeholder={t('settings.printerAsk')}
        data={printers.map((p) => ({ value: p.name, label: p.displayName + (p.isDefault ? ` (${t('settings.printerDefault')})` : '') }))}
        value={s.printer || null}
        onChange={(v) => patch({ printer: v ?? '', printSilent: v ? s.printSilent : false })}
        clearable
      />
      <Switch
        mt={30}
        label={<L k="settings.printSilent" />}
        checked={s.printSilent}
        disabled={!s.printer}
        onChange={(e) => patch({ printSilent: e.currentTarget.checked })}
      />
    </SimpleGrid>
  )
}

function ReceiptsTab({ s, patch, saveFirst }: { s: PublicSettings; patch: Patch; saveFirst: () => Promise<void> }): JSX.Element {
  const { t } = useTranslation()
  const [pending, setPending] = useState(0)
  useEffect(() => {
    call<number>('email:pending').then(setPending).catch(() => {})
  }, [])
  const e = s.email
  const pe = (p: Partial<Settings['email']>): void => patch({ email: { ...e, ...p } })
  return (
    <Stack>
      <SimpleGrid cols={2}>
        <div>
          <Text size="sm" fw={500} mb={4}>{t('settings.receiptLang')}</Text>
          <SegmentedControl fullWidth value={s.receiptDefaultLang} onChange={(v) => patch({ receiptDefaultLang: v as 'ar' | 'en' })} data={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} />
        </div>
        <div>
          <Text size="sm" fw={500} mb={4}>{t('settings.paper')}</Text>
          <SegmentedControl fullWidth value={s.receiptPaper} onChange={(v) => patch({ receiptPaper: v as 'A4' | 'A5' })} data={['A5', 'A4']} />
        </div>
      </SimpleGrid>
      <Textarea label={<L k="settings.footer" />} value={s.receiptFooter} onChange={(ev) => patch({ receiptFooter: ev.currentTarget.value })} autosize minRows={1} />
      <DirPicker label={t('settings.receiptsDir')} value={s.receiptsDir} onChange={(v) => patch({ receiptsDir: v })} hint={t('settings.receiptsDirHint')} />
      <PrinterSettings s={s} patch={patch} />
      <TextInput label={<L k="settings.doctorWhatsapp" />} value={s.doctorWhatsapp} onChange={(ev) => patch({ doctorWhatsapp: ev.currentTarget.value })} classNames={{ input: 'ltr' }} placeholder="01xxxxxxxxx" />

      <Divider label={<Group gap={4}><IconMail size={14} />{t('settings.email')}</Group>} labelPosition="left" mt="sm" />
      <Switch label={<L k="settings.emailEnabled" />} checked={e.enabled} onChange={(ev) => pe({ enabled: ev.currentTarget.checked })} />
      {e.enabled && (
        <>
          <Alert color="gray" variant="light" icon={<IconInfoCircle />}>{t('settings.gmailHelp')}</Alert>
          <SimpleGrid cols={2}>
            <TextInput label={<L k="settings.doctorEmail" />} value={e.doctorEmail} onChange={(ev) => pe({ doctorEmail: ev.currentTarget.value })} classNames={{ input: 'ltr' }} />
            <TextInput label={<L k="settings.smtpUser" />} value={e.user} onChange={(ev) => pe({ user: ev.currentTarget.value })} classNames={{ input: 'ltr' }} />
            <PasswordInput
              label={<L k="settings.smtpPass" />}
              description={s.emailPassSet ? t('settings.smtpPassSet') : undefined}
              value={e.pass}
              onChange={(ev) => pe({ pass: ev.currentTarget.value })}
            />
            <TextInput label={<L k="settings.smtpFrom" />} value={e.from} onChange={(ev) => pe({ from: ev.currentTarget.value })} classNames={{ input: 'ltr' }} />
            <TextInput label={<L k="settings.smtpHost" />} value={e.host} onChange={(ev) => pe({ host: ev.currentTarget.value })} classNames={{ input: 'ltr' }} />
            <Group grow align="flex-end">
              <NumberInput label={<L k="settings.smtpPort" />} value={e.port} onChange={(v) => pe({ port: Number(v) || 465 })} />
              <Switch label={<L k="settings.smtpSecure" />} checked={e.secure} onChange={(ev) => pe({ secure: ev.currentTarget.checked })} mb={8} />
            </Group>
          </SimpleGrid>
          <Switch label={<L k="settings.autoSend" />} checked={e.autoSend} onChange={(ev) => pe({ autoSend: ev.currentTarget.checked })} />
          <Group>
            <Button
              variant="light"
              leftSection={<IconMail size={16} />}
              onClick={async () => {
                try {
                  await saveFirst()
                  await call('email:test')
                  showOk(t('settings.testSent'))
                } catch (err) {
                  showError(err)
                }
              }}
            >
              {t('settings.testEmail')}
            </Button>
            {pending > 0 && <Badge color="orange">{t('settings.pendingEmails', { count: pending })}</Badge>}
          </Group>
        </>
      )}
    </Stack>
  )
}

function UsersTab(): JSX.Element {
  const { t } = useTranslation()
  const { user: me } = useSession()
  const [users, setUsers] = useState<User[]>([])
  const [form, setForm] = useState<{ username: string; displayName: string; role: Role; password: string } | null>(null)
  const load = (): void => void call<User[]>('users:list').then(setUsers).catch(showError)
  useEffect(load, [])

  const resetPw = async (u: User): Promise<void> => {
    const pw = await askPassword({ title: `${t('settings.resetPassword')} — ${u.username}`, label: t('auth.newPassword'), description: t('auth.weakPassword') })
    if (!pw) return
    try {
      await call('users:resetPassword', { id: u.id, password: pw })
      showOk(t('auth.passwordChanged'))
    } catch (e) {
      showError(e)
    }
  }
  const update = (u: User, p: { role?: Role; active?: boolean }): void => {
    call('users:update', { id: u.id, ...p }).then(load).catch(showError)
  }

  return (
    <Stack>
      <Alert color="gray" variant="light" icon={<IconShieldLock />}>{t('settings.staffLimits')}</Alert>
      <Group justify="flex-end">
        <Button leftSection={<IconUserPlus size={16} />} onClick={() => setForm({ username: '', displayName: '', role: 'staff', password: '' })}>
          {t('settings.addUser')}
        </Button>
      </Group>
      <Table highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('auth.username')}</Table.Th>
            <Table.Th>{t('common.name')}</Table.Th>
            <Table.Th>{t('settings.role')}</Table.Th>
            <Table.Th>{t('settings.lastLogin')}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {users.map((u) => (
            <Table.Tr key={u.id} style={{ opacity: u.active ? 1 : 0.5 }}>
              <Table.Td className="ltr">{u.username}</Table.Td>
              <Table.Td>{u.display_name} {!u.active && <Badge size="xs" color="gray">{t('settings.disabled')}</Badge>}</Table.Td>
              <Table.Td><Badge variant={u.role === 'admin' ? 'filled' : 'light'} color={u.role === 'admin' ? 'dark' : 'gray'}>{u.role === 'admin' ? t('settings.admin') : t('settings.staff')}</Badge></Table.Td>
              <Table.Td className="num">{u.last_login?.slice(0, 16) ?? '—'}</Table.Td>
              <Table.Td>
                <Menu>
                  <Menu.Target>
                    <Button size="compact-sm" variant="subtle"><IconDots size={16} /></Button>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item onClick={() => void resetPw(u)}>{t('settings.resetPassword')}</Menu.Item>
                    {u.id !== me?.id && (
                      <>
                        <Menu.Item onClick={() => update(u, { role: u.role === 'admin' ? 'staff' : 'admin' })}>
                          {t('settings.role')}: {u.role === 'admin' ? t('settings.staff') : t('settings.admin')}
                        </Menu.Item>
                        <Menu.Item color={u.active ? 'red' : undefined} onClick={() => update(u, { active: !u.active })}>
                          {u.active ? t('settings.disable') : t('settings.enable')}
                        </Menu.Item>
                      </>
                    )}
                  </Menu.Dropdown>
                </Menu>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Modal opened={!!form} onClose={() => setForm(null)} title={t('settings.addUser')}>
        {form && (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              try {
                await call('users:create', form)
                setForm(null)
                load()
              } catch (err) {
                showError(err)
              }
            }}
          >
            <Stack>
              <TextInput label={<L k="auth.username" />} value={form.username} onChange={(e) => setForm({ ...form, username: e.currentTarget.value })} required classNames={{ input: 'ltr' }} data-autofocus />
              <TextInput label={<L k="common.name" />} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.currentTarget.value })} required />
              <SegmentedControl value={form.role} onChange={(v) => setForm({ ...form, role: v as Role })} data={[{ value: 'staff', label: t('settings.staff') }, { value: 'admin', label: t('settings.admin') }]} />
              <PasswordInput label={<L k="auth.password" />} description={t('auth.weakPassword')} value={form.password} onChange={(e) => setForm({ ...form, password: e.currentTarget.value })} required />
              <Button type="submit" disabled={form.password.length < 8}>{t('common.save')}</Button>
            </Stack>
          </form>
        )}
      </Modal>
    </Stack>
  )
}

function ExportModal({ opened, onClose }: { opened: boolean; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [pw, setPw] = useState('')
  const [ex, setEx] = useState('')
  const [ex2, setEx2] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (opened) { setPw(''); setEx(''); setEx2('') }
  }, [opened])
  return (
    <Modal opened={opened} onClose={onClose} title={t('settings.exportTitle')}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            const r = await call<{ file: string } | null>('backup:export', { password: pw, exportPassword: ex })
            if (r) {
              showOk(`${t('settings.exported')}: ${r.file}`)
              onClose()
            }
          } catch (err) {
            showError(err)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Stack>
          <Text size="sm">{t('settings.exportHint')}</Text>
          <PasswordInput label={<L k="settings.yourPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required data-autofocus />
          <Divider />
          <PasswordInput label={<L k="settings.exportPassword" />} description={t('auth.weakPassword')} value={ex} onChange={(e) => setEx(e.currentTarget.value)} required />
          <PasswordInput
            label={<L k="settings.confirmExportPassword" />}
            value={ex2}
            onChange={(e) => setEx2(e.currentTarget.value)}
            error={ex2 && ex !== ex2 ? t('auth.passwordsDontMatch') : undefined}
            required
          />
          <Button type="submit" loading={busy} disabled={!pw || ex.length < 8 || ex !== ex2} leftSection={<IconDatabaseExport size={16} />}>
            {t('settings.exportBtn')}
          </Button>
        </Stack>
      </form>
    </Modal>
  )
}

function ImportModal({ file, onClose }: { file: { file: string; header: BackupHeader } | null; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { refresh } = useSession()
  const [pw, setPw] = useState('')
  const [ex, setEx] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (file) { setPw(''); setEx('') }
  }, [file])
  return (
    <Modal opened={!!file} onClose={onClose} title={t('settings.importTitle')}>
      {file && (
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            try {
              await call('backup:import', { file: file.file, password: pw, exportPassword: ex })
              showOk(t('settings.imported'))
              onClose()
              await refresh()
            } catch (err) {
              showError(err)
            } finally {
              setBusy(false)
            }
          }}
        >
          <Stack>
            <Alert color="orange" icon={<IconDatabaseImport />}>
              {t('settings.importConfirm', { date: file.header.createdAt, ...file.header.counts })}
            </Alert>
            <Text size="sm" c="dimmed">{t('settings.importHint')}</Text>
            <PasswordInput label={<L k="settings.yourPassword" />} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required data-autofocus />
            <PasswordInput label={<L k="settings.exportPassword" />} value={ex} onChange={(e) => setEx(e.currentTarget.value)} required />
            <Button type="submit" color="red" loading={busy} disabled={!pw || !ex}>{t('settings.importTitle')}</Button>
          </Stack>
        </form>
      )}
    </Modal>
  )
}

function BackupTab({ s, patch, saveFirst }: { s: PublicSettings; patch: Patch; saveFirst: () => Promise<void> }): JSX.Element {
  const { t } = useTranslation()
  const [exportOpen, setExportOpen] = useState(false)
  const [importFile, setImportFile] = useState<{ file: string; header: BackupHeader } | null>(null)
  const [autos, setAutos] = useState<AutoBackup[]>([])
  const loadAutos = (): void => void call<AutoBackup[]>('backup:listAuto').then(setAutos).catch(showError)
  useEffect(loadAutos, [s.backupDir])

  const csv = async (kind: 'patients' | 'inventory' | 'invoices'): Promise<void> => {
    const pw = await askPassword({ title: t('settings.csvTitle'), label: t('settings.yourPassword') })
    if (!pw) return
    try {
      const n = await call<number | null>('export:csv', { kind, password: pw })
      if (n !== null) showOk(`${t('common.done')} (${n})`)
    } catch (e) {
      showError(e)
    }
  }

  return (
    <Stack>
      <SimpleGrid cols={2}>
        <Card withBorder>
          <Group mb="xs"><IconDatabaseExport /><Text fw={600}>{t('settings.exportTitle')}</Text></Group>
          <Text size="sm" c="dimmed" mb="md">{t('settings.exportHint')}</Text>
          <Button style={{ alignSelf: 'flex-start', marginTop: 'auto' }} onClick={() => setExportOpen(true)}>{t('settings.exportBtn')}</Button>
        </Card>
        <Card withBorder>
          <Group mb="xs"><IconDatabaseImport /><Text fw={600}>{t('settings.importTitle')}</Text></Group>
          <Text size="sm" c="dimmed" mb="md">{t('settings.importHint')}</Text>
          <Button
            style={{ alignSelf: 'flex-start', marginTop: 'auto' }}
            color="orange"
            variant="light"
            onClick={async () => {
              try {
                const r = await call<{ file: string; header: BackupHeader } | null>('backup:pickFile')
                if (r) setImportFile(r)
              } catch (e) {
                showError(e)
              }
            }}
          >
            {t('settings.importBtn')}
          </Button>
        </Card>
      </SimpleGrid>

      <Card withBorder>
        <Group mb="xs"><IconHistory /><Text fw={600}>{t('settings.autoBackups')}</Text></Group>
        <Text size="sm" c="dimmed" mb="sm">{t('settings.autoBackupsHint')}</Text>
        <DirPicker label={t('settings.backupDir')} value={s.backupDir} onChange={(v) => patch({ backupDir: v })} />
        <Group mt="sm">
          <Button
            variant="light"
            onClick={async () => {
              try {
                await saveFirst()
                await call('backup:runNow')
                showOk(t('common.done'))
                loadAutos()
              } catch (e) {
                showError(e)
              }
            }}
          >
            {t('settings.backupNow')}
          </Button>
        </Group>
        <Table mt="sm">
          <Table.Tbody>
            {autos.slice(0, 30).map((b) => (
              <Table.Tr key={b.path}>
                <Table.Td className="ltr" style={{ fontSize: 12 }}>{b.name}</Table.Td>
                <Table.Td className="num">{(b.size / 1024 / 1024).toFixed(1)} MB</Table.Td>
                <Table.Td w={100}>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="orange"
                    onClick={async () => {
                      if (!(await confirmAction({ title: t('settings.restore'), message: t('settings.restoreConfirm'), danger: true }))) return
                      const pw = await askPassword({ title: t('settings.restore'), label: t('settings.yourPassword') })
                      if (!pw) return
                      call('backup:restoreAuto', { path: b.path, password: pw }).catch(showError)
                    }}
                  >
                    {t('settings.restore')}
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>

      <Card withBorder>
        <Group mb="sm"><IconFileSpreadsheet /><Text fw={600}>{t('settings.csvTitle')}</Text></Group>
        <Group>
          <Button variant="default" onClick={() => void csv('patients')}>{t('patients.title')}</Button>
          <Button variant="default" onClick={() => void csv('invoices')}>{t('nav.invoices')}</Button>
          <Button variant="default" onClick={() => void csv('inventory')}>{t('nav.inventory')}</Button>
        </Group>
      </Card>
      <ExportModal opened={exportOpen} onClose={() => setExportOpen(false)} />
      <ImportModal file={importFile} onClose={() => setImportFile(null)} />
    </Stack>
  )
}

function SecurityTab({ s, patch }: { s: PublicSettings; patch: Patch }): JSX.Element {
  const { t } = useTranslation()
  const [code, setCode] = useState<string | null>(null)
  return (
    <Stack>
      <NumberInput label={<L k="settings.autoLock" />} value={s.autoLockMinutes} onChange={(v) => patch({ autoLockMinutes: Number(v) || 0 })} min={0} max={240} w={360} />
      <Card withBorder>
        <Text fw={600}>{t('settings.recoveryTitle')}</Text>
        <Text size="sm" c="dimmed" mb="sm">{t('settings.recoveryHint')}</Text>
        {code ? (
          <RecoveryCodeBox code={code} clinic={s.clinicName} />
        ) : (
          <Button
            style={{ alignSelf: 'flex-start' }}
            variant="light"
            color="orange"
            onClick={async () => {
              const pw = await askPassword({ title: t('settings.newRecovery'), label: t('settings.yourPassword') })
              if (!pw) return
              try {
                setCode(await call<string>('auth:regenerateRecovery', { password: pw }))
              } catch (e) {
                showError(e)
              }
            }}
          >
            {t('settings.newRecovery')}
          </Button>
        )}
      </Card>
    </Stack>
  )
}

/** "About & updates": app identity, version, build date and the update control. */
function UpdatesTab(): JSX.Element {
  const { t } = useTranslation()
  const { status } = useSession()
  const [u, setU] = useState<UpdaterStatus>({ state: 'idle' })
  useEffect(() => {
    call<UpdaterStatus>('updater:status').then(setU).catch(() => {})
    return window.api.on('updater:status', (d) => setU(d as UpdaterStatus))
  }, [])
  const row = (label: string, value: ReactNode): JSX.Element => (
    <Group justify="space-between" py={8} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
      <Text size="sm" c="dimmed">{label}</Text>
      <Text size="sm" fw={500}>{value}</Text>
    </Group>
  )
  return (
    <Stack>
      <Group gap="md" wrap="nowrap">
        <ThemeIcon size={56} radius="sm" color="dark">
          <IconPlus size={30} strokeWidth={3} />
        </ThemeIcon>
        <div>
          <Text fw={700} size="lg">{t('app.name')}</Text>
          <Text size="sm" c="dimmed">{t('settings.aboutTagline')}</Text>
        </div>
      </Group>

      <Card withBorder padding="md">
        {row(t('settings.version'), <span className="ltr">v{status?.version}</span>)}
        {row(t('app.built'), <span className="ltr">{__BUILD_DATE__}</span>)}
        {row(
          t('settings.madeBy'),
          <Anchor size="sm" onClick={() => call('app:openAuthor').catch(showError)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <IconGithub size={14} /> {AUTHOR}
          </Anchor>
        )}
        <Group justify="space-between" mt="md" wrap="nowrap">
          <UpdateCheck />
          <Anchor size="sm" onClick={() => call('app:openReleases').catch(showError)} style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
            {t('settings.allReleases')}
          </Anchor>
        </Group>
      </Card>

      {u.state === 'available' && u.notes && (
        <Card withBorder>
          <Text fw={600} mb={4}>{t('settings.whatsNew')}</Text>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{u.notes}</Text>
        </Card>
      )}
      <Text size="xs" c="dimmed">{t('settings.autoUpdateNote')}</Text>
    </Stack>
  )
}

/** The stored details as readable text, e.g. "Number 3 · Total 5500". */
function auditDetails(r: AuditEntry, t: (k: string, d: string) => string): string {
  if (!r.details) return ''
  try {
    const d = JSON.parse(r.details) as unknown
    if (!d || typeof d !== 'object' || Array.isArray(d)) return r.details
    return Object.entries(d)
      .filter(([, v]) => v !== null && v !== '' && typeof v !== 'object')
      .map(([k, v]) => `${t(`audit.field.${k}`, k)}: ${v}`)
      .join(' · ')
  } catch {
    return r.details
  }
}

function AuditTab(): JSX.Element {
  const { t } = useTranslation()
  const [rows, setRows] = useState<AuditEntry[]>([])
  useEffect(() => {
    call<AuditEntry[]>('audit:list', { limit: 300 }).then(setRows).catch(showError)
  }, [])
  return (
    <Table highlightOnHover>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t('common.date')}</Table.Th>
          <Table.Th>{t('settings.user')}</Table.Th>
          <Table.Th>{t('settings.action')}</Table.Th>
          <Table.Th>{t('settings.details')}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.id}>
            <Table.Td className="num" w={160}>{r.at}</Table.Td>
            <Table.Td>{r.username}</Table.Td>
            <Table.Td><Text size="sm" fw={500}>{t(`audit.${r.action}`, r.action.replace(/_/g, ' '))}</Text></Table.Td>
            <Table.Td c="dimmed">{auditDetails(r, t)}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  )
}

export default function SettingsPage(): JSX.Element {
  const { t } = useTranslation()
  const { settings, setSettings } = useSession()
  const [s, setS] = useState<PublicSettings | null>(settings)
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    if (!dirty) setS(settings)
  }, [settings, dirty])

  if (!s) return <PageLoader />
  const patch: Patch = (p) => {
    setS((prev) => (prev ? { ...prev, ...p } : prev))
    setDirty(true)
  }
  const save = async (): Promise<void> => {
    const saved = await call<PublicSettings>('settings:save', s)
    setSettings(saved)
    setS(saved)
    setDirty(false)
  }
  const saveClick = (): void => {
    save().then(() => showOk(t('common.saved'))).catch(showError)
  }
  const saveFirst = async (): Promise<void> => {
    if (dirty) await save()
  }

  return (
    <>
      <Title order={2} mb="md">{t('settings.title')}</Title>
      <Tabs className="fill" defaultValue={new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('tab') ?? 'clinic'}>
        <Card withBorder className="fill">
          <Tabs.List className="navbar">
            <Tabs.Tab value="clinic" leftSection={<IconBuildingHospital size={16} />}>{t('settings.clinic')}</Tabs.Tab>
            <Tabs.Tab value="receipts" leftSection={<IconReceipt size={16} />}>{t('settings.receipts')}</Tabs.Tab>
            <Tabs.Tab value="users" leftSection={<IconUsers size={16} />}>{t('settings.users')}</Tabs.Tab>
            <Tabs.Tab value="backup" leftSection={<IconDatabaseExport size={16} />}>{t('settings.backup')}</Tabs.Tab>
            <Tabs.Tab value="security" leftSection={<IconShieldLock size={16} />}>{t('settings.security')}</Tabs.Tab>
            <Tabs.Tab value="updates" leftSection={<IconCloudDownload size={16} />}>{t('settings.aboutUpdates')}</Tabs.Tab>
            <Tabs.Tab value="audit" leftSection={<IconHistory size={16} />}>{t('settings.audit')}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="clinic"><ClinicTab s={s} patch={patch} /><SaveBar dirty={dirty} onSave={saveClick} /></Tabs.Panel>
          <Tabs.Panel value="receipts"><ReceiptsTab s={s} patch={patch} saveFirst={saveFirst} /><SaveBar dirty={dirty} onSave={saveClick} /></Tabs.Panel>
          <Tabs.Panel value="users"><UsersTab /></Tabs.Panel>
          <Tabs.Panel value="backup"><BackupTab s={s} patch={patch} saveFirst={saveFirst} /><SaveBar dirty={dirty} onSave={saveClick} /></Tabs.Panel>
          <Tabs.Panel value="security"><SecurityTab s={s} patch={patch} /><SaveBar dirty={dirty} onSave={saveClick} /></Tabs.Panel>
          <Tabs.Panel value="updates"><UpdatesTab /></Tabs.Panel>
          <Tabs.Panel value="audit"><AuditTab /></Tabs.Panel>
        </Card>
      </Tabs>
    </>
  )
}
