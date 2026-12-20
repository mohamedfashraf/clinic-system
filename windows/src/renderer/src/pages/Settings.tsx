import { useSync } from '../components/SyncBadge'
import { pulse } from '../pulse'
import LaptopsTab from './Laptops'
import { useKept } from '../kept'
import { ListSkeleton } from '../components/Loading'
import { AUTHOR, IS_IOS, UpdateCheck } from '../components/AppFooter'
import { OkText } from '../components/OkText'
import { L } from '../components/FieldLabel'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PAGES, STOCK_ADD, STOCK_REMOVE, type Page } from '@shared/access'
import { backupReason, showBackupError, BackupStatusBox, useBackupStatus } from '../components/BackupStatus'
import { Accordion, ActionIcon, Checkbox, CloseButton, Pagination, Tooltip, UnstyledButton } from '@mantine/core'
import { CHANGELOG } from '../changelog'
import { DatePickerInput } from '@mantine/dates'
import { useLiveTick } from '../live'
import { clock, parseYmd, short, ymd } from '../format'
import { Empty } from '../components/Empty'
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
  Anchor
} from '@mantine/core'
import { Hospital as IconBuildingHospital, CloudDownload as IconCloudDownload, DatabaseBackup as IconDatabaseExport, ArchiveRestore as IconDatabaseImport, Ellipsis as IconDots, FileSpreadsheet as IconFileSpreadsheet, Folder as IconFolder, History as IconHistory, KeyRound as IconKey, Laptop as IconLaptop, Pencil as IconPencil, Info as IconInfoCircle, Mail as IconMail, Receipt as IconReceipt, RefreshCw as IconRefresh, ShieldCheck as IconShieldLock, UserPlus as IconUserPlus, Users as IconUsers, FilterX as IconFilterX, Github as IconGithub, Search as IconSearch, ImagePlus as IconImagePlus, Check as IconCheck } from 'lucide-react'
import { Logo } from '../components/Logo'
import { HelloSwitch } from '../components/HelloLogin'
import { useTranslation } from 'react-i18next'
import type { AuditEntry, AuditPage, AutoBackup, BackupHeader, BackupStatus, Role, Settings, SyncDevice, UpdaterStatus, User } from '@shared/types'
import { call, showError, showOk } from '../api'
import { useSession, type PublicSettings } from '../session'
import { askPassword, confirmAction, RecoveryCodeBox } from '../components/common'
import { SectionCard } from '../components/SectionCard'

type Patch = (p: Partial<Settings>) => void

/** Shows only once something changed (owner chose it): a bar at the bottom of the card with Undo and Save, then
 *  "Saved" for a moment. Any tab: a change on one tab is never forgotten when another is opened. */
function ChangesBar({ dirty, onSave, onUndo }: { dirty: boolean; onSave: () => Promise<void>; onUndo: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const h = setTimeout(() => setDone(false), 1_600)
    return () => clearTimeout(h)
  }, [done])
  useEffect(() => {
    if (dirty) setDone(false)
  }, [dirty])
  const save = (): void => {
    setBusy(true)
    onSave().then(() => setDone(true), showError).finally(() => setBusy(false))
  }
  const shown = dirty || done
  return (
    <div className="changes-bar" data-shown={shown || undefined} data-done={done && !dirty ? '' : undefined} role="status" aria-hidden={!shown}>
      {done && !dirty ? (
        <Group gap={8} wrap="nowrap"><IconCheck size={16} /><Text size="sm" fw={600}>{t('common.saved')}</Text></Group>
      ) : (
        <>
          <span className="changes-dot" />
          <Text size="sm" fw={600} style={{ flex: 1 }}>{t('settings.unsaved')}</Text>
          <Button size="compact-md" variant="default" className="cb-undo" onClick={onUndo} disabled={busy} tabIndex={shown ? 0 : -1}>{t('settings.undo')}</Button>
          <Button size="compact-md" className="cb-save" onClick={save} loading={busy} tabIndex={shown ? 0 : -1}>{t('common.save')}</Button>
        </>
      )}
    </div>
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
        <TextInput label={<L k="settings.website" />} value={s.clinicWebsite} onChange={(e) => patch({ clinicWebsite: e.currentTarget.value })} classNames={{ input: 'ltr' }} placeholder="www.example.com" />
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
                <small>{[s.clinicAddress, s.clinicPhone, s.clinicWebsite.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && ' · '}<bdi>{x}</bdi></span>)}</small>
              </div>
            </div>
            {[70, 100, 100, 55, 40].map((w, i) => <i key={i} style={{ width: w + '%' }} />)}
          </div>
        </div>
      </aside>
    </div>
  )
}

function DirPicker({ label, value, onChange, hint, clear }: { label: ReactNode; value: string; onChange: (v: string) => void; hint?: string; clear?: string }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Group align="flex-end" wrap="nowrap">
      <TextInput label={label} description={hint} value={value} placeholder={clear} readOnly style={{ flex: 1 }} classNames={{ input: 'ltr' }} rightSection={clear && value ? <CloseButton size="sm" aria-label={clear} onClick={() => onChange('')} /> : undefined} />
      <Button
        variant="default"
        leftSection={<IconFolder size={16} />}
        onClick={async () => {
          const d = await call<string | null>('settings:chooseDir', {}).catch(showError)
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
  const { user: me, refresh } = useSession()
  const [users, setUsers] = useState<User[] | null>(null)
  const [openForm, setForm] = useState<{ id?: number; username: string; displayName: string; role: Role; pages: Page[] | null; dev: boolean; stock: number; active: boolean; password: string } | null>(null)
  const form = useKept(openForm)
  const rtlComma = document.documentElement.dir === 'rtl' ? '، ' : ', '
  const load = (): void => void call<User[]>('users:list').then(setUsers).catch(showError)
  // Live: a login or logout on any device shows here by itself.
  const tick = useLiveTick()
  const synced = !!useSync()?.on
  const [devices, setDevices] = useState<SyncDevice[]>([])
  useEffect(load, [tick])
  useEffect(() => {
    if (!synced) return setDevices([])
    call<{ rows: SyncDevice[] }>('sync:devices').then((r) => setDevices(r.rows)).catch(() => {})
  }, [tick, synced])
  const onlineOn = (id: number): string[] => devices.filter((d) => (d.connected || d.me) && d.user === id).map((d) => d.name)

  const resetPw = async (u: User): Promise<void> => {
    const pw = await askPassword({ title: `${t('settings.resetPassword')} — ${u.username}`, label: t('auth.newPassword'), description: t('auth.weakPassword'), run: (password) => call('users:resetPassword', { id: u.id, password }) })
    if (pw) showOk(t('auth.passwordChanged'))
  }
  const edit = (u: User): void => setForm({ id: u.id, username: u.username, displayName: u.display_name, role: u.role, pages: u.pages ?? null, dev: !!u.dev, stock: u.stock, active: !!u.active, password: '' })

  return (
    <Stack>
      <Alert color="gray" variant="light" icon={<IconShieldLock />}>{t('settings.staffLimits')}</Alert>
      <Group justify="flex-end">
        <Button leftSection={<IconUserPlus size={16} />} onClick={() => setForm({ username: '', displayName: '', role: 'staff', pages: null, dev: false, stock: 0, active: true, password: '' })}>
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
          {users?.map((u) => {
            const on = onlineOn(u.id)
            const online = on.length > 0 || u.id === me?.id
            return (
            <Table.Tr key={u.id} data-pulse={`user-${u.id}`} className="clickable-row" onClick={() => edit(u)} style={{ opacity: u.active ? 1 : 0.5 }}>
              <Table.Td className="ltr">{u.username}</Table.Td>
              <Table.Td>{u.display_name} {!u.active && <Badge size="xs" color="gray">{t('settings.disabled')}</Badge>}</Table.Td>
              <Table.Td><Badge variant={u.role === 'admin' ? 'filled' : 'light'} color={u.role === 'admin' ? 'dark' : 'gray'}>{u.role === 'admin' ? t('settings.admin') : u.dev ? t('settings.dev') : u.pages ? t('settings.custom') : t('settings.staff')}</Badge>{u.pages && <Text size="xs" c="dimmed" mt={2}>{u.pages.map((x) => t(`settings.page.${x}`)).join(rtlComma)}</Text>}{!!u.stock && <Text size="xs" c="dimmed" mt={2}>{[u.stock & STOCK_ADD && t('settings.stockAdd'), u.stock & STOCK_REMOVE && t('settings.stockRemove')].filter(Boolean).join(rtlComma)}</Text>}</Table.Td>
              <Table.Td>
                {online && <Group gap={6} wrap="nowrap"><span className="live-dot on" /><Text size="sm">{[t('sync.onlineNow'), ...on].join(' · ')}</Text></Group>}
                <Text size={online ? 'xs' : 'sm'} c={online ? 'dimmed' : undefined} className="num">{short(u.last_login)}</Text>
              </Table.Td>
              <Table.Td ta="end" onClick={(e) => e.stopPropagation()}>
                <Menu>
                  <Menu.Target>
                    <Button size="compact-sm" variant="subtle" aria-label={t('common.edit')}><IconDots size={16} /></Button>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => edit(u)}>{t('common.edit')}</Menu.Item>
                    <Menu.Item leftSection={<IconKey size={14} />} onClick={() => void resetPw(u)}>{t('settings.resetPassword')}</Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              </Table.Td>
            </Table.Tr>
            )
          })}
        </Table.Tbody>
      </Table>
      {!users && <ListSkeleton rows={3} />}
      <Modal opened={!!openForm} onClose={() => setForm(null)} title={t(form?.id ? 'settings.editUser' : 'settings.addUser')}>
        {form && (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              try {
                if (!form.id) await call('users:create', { ...form, access: form.dev ? null : form.pages })
                else {
                  const self = form.id === me?.id
                  await call('users:update', { id: form.id, username: form.username, displayName: form.displayName, ...(!self && { role: form.role, access: form.dev ? null : form.pages, dev: form.dev, stock: form.stock, active: form.active }) })
                  if (self) await refresh() // the name in the header
                }
                showOk(t('common.saved'))
                if (form.id) pulse(`user-${form.id}`)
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
              {form.id === me?.id ? (
                <Text size="xs" c="dimmed">{t('settings.ownAccess')}</Text>
              ) : (
              <>
                <SegmentedControl
                  value={form.role === 'admin' ? 'admin' : form.dev ? 'dev' : form.pages ? 'custom' : 'staff'}
                  onChange={(v) => setForm({ ...form, role: v === 'admin' ? 'admin' : 'staff', pages: v === 'custom' ? ['patients'] : null, dev: v === 'dev' })}
                  data={[{ value: 'staff', label: t('settings.staff') }, { value: 'custom', label: t('settings.custom') }, { value: 'admin', label: t('settings.admin') }, { value: 'dev', label: t('settings.dev') }]}
                />
                <Text size="xs" c="dimmed" mt={-8}>{t(form.role === 'admin' ? 'settings.adminHint' : form.dev ? 'settings.devHint' : form.pages ? 'settings.customHint' : 'settings.staffHint')}</Text>
                {form.role !== 'admin' && !form.dev && form.pages && (
                  <Checkbox.Group value={form.pages} onChange={(v) => setForm({ ...form, pages: PAGES.filter((x) => v.includes(x)) })} label={<L k="settings.pages" />}>
                    <div className="page-picks">
                      {PAGES.map((x) => <Checkbox key={x} value={x} label={t(`settings.page.${x}`)} />)}
                    </div>
                  </Checkbox.Group>
                )}
                {form.role !== 'admin' && !form.dev && (!form.pages || form.pages.includes('inventory')) && (
                  <>
                    <Switch label={<L k="settings.stockAdd" />} checked={!!(form.stock & STOCK_ADD)} onChange={() => setForm({ ...form, stock: form.stock ^ STOCK_ADD })} />
                    <Switch label={<L k="settings.stockRemove" />} checked={!!(form.stock & STOCK_REMOVE)} onChange={() => setForm({ ...form, stock: form.stock ^ STOCK_REMOVE })} />
                  </>
                )}
              </>
              )}
              {form.id ? (
                form.id !== me?.id && <Switch label={<L k="settings.userActive" />} checked={form.active} onChange={(e) => setForm({ ...form, active: e.currentTarget.checked })} />
              ) : (
              <PasswordInput label={<L k="auth.password" />} description={t('auth.weakPassword')} value={form.password} onChange={(e) => setForm({ ...form, password: e.currentTarget.value })} required />
              )}
              <Button type="submit" disabled={(form.role !== 'admin' && form.pages?.length === 0) || (form.id ? !form.username.trim() || !form.displayName.trim() : form.password.length < 8)}>{t('common.save')}</Button>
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
            const r = await call<{ file: string; missingPhotos: number } | null>('backup:export', { password: pw, exportPassword: ex })
            if (r) {
              showOk(`${t('settings.exported')}: ${r.file}`)
              if (r.missingPhotos > 0) showError(new Error(t('backups.missingPhotos', { n: r.missingPhotos })))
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

function ImportModal({ file: openFile, onClose }: { file: { file: string; header: BackupHeader } | null; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { refresh } = useSession()
  const file = useKept(openFile)
  const sync = useSync()
  const [pw, setPw] = useState('')
  const [ex, setEx] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (openFile) { setPw(''); setEx('') }
  }, [openFile])
  return (
    <Modal opened={!!openFile} onClose={onClose} title={t('settings.importTitle')}>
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
              {t('settings.importConfirm', { date: short(file.header.createdAt), ...file.header.counts })}
            </Alert>
            <Text size="sm" c="dimmed">{t('settings.importHint')}</Text>
            {sync?.on && <Alert color="red" icon={<IconDatabaseImport />}>{t('sync.restoreAll')}</Alert>}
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
  const [autos, setAutos] = useState<AutoBackup[] | null>(null)
  const status = useBackupStatus(true)
  const sync = useSync()
  const loadAutos = (): void => void call<AutoBackup[]>('backup:listAuto').then(setAutos).catch(showError)
  useEffect(loadAutos, [s.backupDir, status?.last])

  const csv = async (kind: 'patients' | 'inventory' | 'invoices'): Promise<void> => {
    let n: number | null = null
    const pw = await askPassword({ title: t('settings.csvTitle'), label: t('settings.yourPassword'), run: async (password) => { n = await call<number | null>('export:csv', { kind, password }) } })
    if (pw && n !== null) showOk(`${t('common.done')} (${n})`)
  }

  return (
    <Stack>
      <BackupStatusBox s={status} noButton />
      <SimpleGrid cols={2}>
        <SectionCard title={t('settings.exportTitle')} icon={<IconDatabaseExport />}>
          <Text size="sm" c="dimmed" mb="md">{t('settings.exportHint')}</Text>
          <Button style={{ alignSelf: 'flex-start', marginTop: 'auto' }} onClick={() => setExportOpen(true)}>{t('settings.exportBtn')}</Button>
        </SectionCard>
        <SectionCard title={t('settings.importTitle')} icon={<IconDatabaseImport />}>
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
        </SectionCard>
      </SimpleGrid>

      <SectionCard title={t('settings.autoBackups')} icon={<IconHistory />}>
        <Text size="sm" c="dimmed" mb="sm">{t('settings.autoBackupsHint')}</Text>
        <Stack gap="sm">
          <DirPicker label={<L k="settings.backupDir" />} value={s.backupDir} onChange={(v) => patch({ backupDir: v })} />
          <DirPicker label={<L k="settings.backupCopyDir" />} value={s.backupCopyDir} onChange={(v) => patch({ backupCopyDir: v })} clear={t('settings.noCopy')} />
        </Stack>
        <Group mt="sm">
          <Button
            variant="light"
            data-pulse="backup-now"
            onClick={async () => {
              try {
                await saveFirst()
                const r = await call<BackupStatus>('backup:runNow')
                if (r.copyError) showError(new Error(t('backups.copyFailed', { error: backupReason(r.copyError) })))
                else {
                  showOk(t('backups.done'))
                  pulse('backup-now')
                }
                loadAutos()
              } catch (e) {
                showBackupError(e)
              }
            }}
          >
            {t('settings.backupNow')}
          </Button>
        </Group>
        {!autos && <ListSkeleton rows={3} />}
        <Table mt="sm">
          <Table.Tbody>
            {autos?.slice(0, 30).map((b) => (
              <Table.Tr key={b.path}>
                <Table.Td>
                  <Text size="sm">{backupKind(b.name, t)}</Text>
                  <Text size="xs" c="dimmed" className="num">{backupTime(b.name) ?? b.name}</Text>
                </Table.Td>
                <Table.Td className="num">{(b.size / 1024 / 1024).toFixed(1)} MB</Table.Td>
                <Table.Td w={100}>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="orange"
                    onClick={async () => {
                      if (!(await confirmAction({ title: t('settings.restore'), message: t('settings.restoreConfirm') + (sync?.on ? ' ' + t('sync.restoreAll') : ''), danger: true }))) return
                      await askPassword({ title: t('settings.restore'), label: t('settings.yourPassword'), run: (password) => call('backup:restoreAuto', { path: b.path, password }) })
                    }}
                  >
                    {t('settings.restore')}
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </SectionCard>

      <SectionCard title={t('settings.csvTitle')} icon={<IconFileSpreadsheet />}>
        <Group>
          <Button variant="default" onClick={() => void csv('patients')}>{t('patients.title')}</Button>
          <Button variant="default" onClick={() => void csv('invoices')}>{t('nav.invoices')}</Button>
          <Button variant="default" onClick={() => void csv('inventory')}>{t('nav.inventory')}</Button>
        </Group>
      </SectionCard>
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
      <Select
        label={<L k="settings.autoLock" />}
        w={360}
        allowDeselect={false}
        value={String(s.autoLockMinutes)}
        onChange={(v) => patch({ autoLockMinutes: Number(v) || 0 })}
        data={[...new Set([5, 10, 15, 30, 60, 120, 0, s.autoLockMinutes])].map((n) => ({
          value: String(n),
          label: n === 0 ? t('settings.lockNever') : n === 60 ? t('settings.lockHour') : n === 120 ? t('settings.lock2Hours') : t('settings.lockMins', { n })
        }))}
      />
      <Card withBorder>
        <HelloSwitch />
      </Card>
      <SectionCard title={t('settings.recoveryTitle')}>
        <Text size="sm" c="dimmed" mb="sm">{t('settings.recoveryHint')}</Text>
        {code ? (
          <RecoveryCodeBox code={code} clinic={s.clinicName} />
        ) : (
          <Button
            style={{ alignSelf: 'flex-start' }}
            variant="light"
            color="orange"
            onClick={async () => {
              await askPassword({ title: t('settings.newRecovery'), label: t('settings.yourPassword'), run: async (password) => setCode(await call<string>('auth:regenerateRecovery', { password })) })
            }}
          >
            {t('settings.newRecovery')}
          </Button>
        )}
      </SectionCard>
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
        <Logo />
        <div>
          <Text fw={600} size="lg">{t('app.name')}</Text>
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
        <Group mt="md" wrap="nowrap">
          <UpdateCheck steady />
        </Group>
      </Card>

      {u.state === 'available' && u.notes && (
        <SectionCard title={t('settings.whatsNew')}>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{u.notes}</Text>
        </SectionCard>
      )}
      <VersionHistory current={status?.version} />
      <Text size="xs" c="dimmed">{t(IS_IOS ? 'settings.iosUpdateNote' : 'settings.autoUpdateNote')}</Text>
    </Stack>
  )
}

/** Every version and what changed in it: one compact row each (this version open), older ones behind "Show all". */
function VersionHistory({ current }: { current?: string }): JSX.Element {
  const { t, i18n } = useTranslation()
  const [all, setAll] = useState(false)
  const FIRST = 5
  const list = all ? CHANGELOG : CHANGELOG.slice(0, FIRST)
  const ar = i18n.language === 'ar'
  return (
    <SectionCard padding="md" title={t('settings.versions')}>
      <Accordion defaultValue={current} chevronPosition="right" className="versions">
        {list.map((r) => (
          <Accordion.Item key={r.version} value={r.version}>
            <Accordion.Control>
              <Group gap={8} wrap="nowrap" w="100%" pe={8}>
                <Text fw={600} size="sm" className="ltr num">v{r.version}</Text>
                {r.version === current && <Badge size="xs" variant="light" color="gray">{t('settings.thisVersion')}</Badge>}
                <Text size="xs" c="dimmed" ms="auto" className="ltr num">{r.date}</Text>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <ul className="version-notes">
                {(ar ? r.ar : r.en).map((x) => <li key={x}>{x}</li>)}
              </ul>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
      {CHANGELOG.length > FIRST && (
        <Button variant="subtle" color="gray" size="xs" mt={6} onClick={() => setAll(!all)}>
          {all ? t('settings.showFewer') : t('settings.showAllVersions', { n: CHANGELOG.length })}
        </Button>
      )}
    </SectionCard>
  )
}

/** The stored details as readable text, e.g. "Number 3 · Total 5500". */
function auditDetails(r: AuditEntry, t: (k: string, d: string) => string): string {
  if (!r.details) return ''
  try {
    const d = JSON.parse(r.details) as unknown
    if (!d || typeof d !== 'object' || Array.isArray(d)) return r.details
    return Object.entries(d)
      .filter(([k, v]) => v !== null && v !== '' && typeof v !== 'object' && !(k === 'name' && v === r.subject))
      .map(([k, v]) => `${t(`audit.field.${k}`, k)}: ${v}`)
      .join(' · ')
  } catch {
    return r.details
  }
}

const AUDIT_GROUPS: Record<string, string[]> = {
  sales: ['invoice_created', 'payment_added', 'invoice_voided'],
  patients: ['patient_created', 'patient_updated', 'patient_deleted', 'photos_added', 'photo_deleted'],
  stock: ['stock_received', 'box_opened', 'stock_adjusted', 'box_discarded', 'stock_moved', 'branch_created', 'branch_updated', 'branch_deleted', 'branch_products_added', 'product_created', 'product_updated', 'service_created', 'service_updated', 'service_deleted'],
  appointments: ['appointment_created', 'appointment_updated', 'appointment_deleted'],
  users: ['login', 'logout', 'user_created', 'user_updated', 'user_password_reset', 'password_changed', 'password_recovered', 'password_recovered_by_developer', 'recovery_code_regenerated'],
  backup: ['backup_exported', 'backup_import_started', 'backup_imported', 'auto_backup_restored', 'backup_restored_fresh', 'csv_exported', 'setup'],
  sync: ['sync_enabled', 'sync_laptop_added', 'sync_invited', 'sync_users_changed', 'sync_laptop_blocked', 'sync_left']
}
const AUDIT_PAGE = 50

function AuditTab(): JSX.Element {
  const { t } = useTranslation()
  const tick = useLiveTick()
  const [q, setQ] = useState('')
  // '' = everything, 'g:sales' = a whole group, or one activity.
  const [what, setWhat] = useState('')
  const [who, setWho] = useState('')
  const [range, setRange] = useState<[string | null, string | null]>([null, null])
  const [page, setPage] = useState(1)
  const [d, setD] = useState<AuditPage | null>(null)
  const label = (a: string): string => t(`audit.${a}`, a.replace(/_/g, ' '))
  // People's names instead of their login names.
  const [people, setPeople] = useState<User[]>([])
  useEffect(() => void call<User[]>('users:list').then(setPeople).catch(() => undefined), [])
  const nameOf = (username: string | null, id?: number | null): string =>
    people.find((p) => (id != null ? p.id === id : p.username === username))?.display_name || username || '—'

  // Activities in the log that have no group (from an older or newer version) can still be chosen.
  const known = Object.values(AUDIT_GROUPS).flat()
  const loose = (d?.actions ?? []).filter((a) => !known.includes(a))
  const groups: [string, string[]][] = [...Object.entries(AUDIT_GROUPS), ...(loose.length ? [['other', loose] as [string, string[]]] : [])]
  // '' (the default) = every change, without the logins and logouts that would bury them; 'all' = really everything.
  const QUIET = ['login', 'logout']
  const actions = what.startsWith('g:')
    ? groups.find(([g]) => g === what.slice(2))?.[1]
    : what === 'all'
      ? undefined
      : what
        ? [what]
        : [...known, ...loose].filter((a) => !QUIET.includes(a))

  // Typing in the search waits a moment (no search on every key); opening the tab or changing anything else loads at once.
  const lastQ = useRef(q)
  useEffect(() => {
    let old = false
    const typing = q !== lastQ.current
    lastQ.current = q
    const h = setTimeout(() => {
      const term = q.trim().toLowerCase()
      call<AuditPage>('audit:list', {
        q,
        qActions: term ? known.filter((a) => label(a).toLowerCase().includes(term)) : [],
        actions,
        username: who || undefined,
        from: range[0] ?? undefined,
        to: range[1] ?? undefined,
        limit: AUDIT_PAGE,
        offset: (page - 1) * AUDIT_PAGE
      })
        .then((r) => !old && setD(r))
        .catch(showError)
    }, typing ? 200 : 0)
    return () => {
      old = true
      clearTimeout(h)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, what, who, range, page, tick])

  const filtered = !!(q || what || who || range[0] || range[1])
  const clear = (): void => {
    setQ('')
    setWhat('')
    setWho('')
    setRange([null, null])
    setPage(1)
  }
  return (
    <>
      <div className="filters">
        <TextInput leftSection={<IconSearch size={16} />} placeholder={t('audit.search')} aria-label={t('audit.search')} value={q} onChange={(e) => { setQ(e.currentTarget.value); setPage(1) }} />
        <Select
          aria-label={t('settings.action')}
          searchable
          allowDeselect={false}
          value={what}
          onChange={(v) => { setWhat(v ?? ''); setPage(1) }}
          maxDropdownHeight={320}
          data={[
            { value: '', label: t('audit.changes') },
            { value: 'all', label: t('audit.all') },
            ...groups.map(([g, list]) => ({
              group: t(`audit.group.${g}`),
              items: [{ value: `g:${g}`, label: t('audit.allOf', { group: t(`audit.group.${g}`) }) }, ...list.map((a) => ({ value: a, label: label(a) }))]
            }))
          ]}
        />
        <Select
          aria-label={t('settings.user')}
          allowDeselect={false}
          value={who}
          onChange={(v) => { setWho(v ?? ''); setPage(1) }}
          data={[{ value: '', label: t('audit.allUsers') }, ...(d?.users ?? []).map((u) => ({ value: u, label: nameOf(u) }))]}
        />
        <DatePickerInput
          type="range"
          placeholder={`${t('common.from')} – ${t('common.to')}`}
          aria-label={t('common.date')}
          valueFormat="YYYY-MM-DD"
          value={[parseYmd(range[0]), parseYmd(range[1])]}
          onChange={(v) => {
            const [a, b] = v as [Date | null, Date | null]
            setRange([ymd(a), ymd(b)])
            setPage(1)
          }}
        />
        <Tooltip label={t('audit.clear')}>
          <ActionIcon variant="default" size={36} aria-label={t('audit.clear')} disabled={!filtered} onClick={clear}><IconFilterX size={16} /></ActionIcon>
        </Tooltip>
      </div>
      <Table highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={170}>{t('common.date')}</Table.Th>
            <Table.Th w={140}>{t('settings.user')}</Table.Th>
            <Table.Th w={230}>{t('settings.action')}</Table.Th>
            <Table.Th>{t('settings.details')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {d?.rows.map((r) => (
            <Table.Tr key={r.id}>
              <Table.Td className="num">{clock(r.at)}</Table.Td>
              <Table.Td>{nameOf(r.username, r.user_id)}{r.laptop && <Text size="xs" c="dimmed"><span className="doc-no">{r.laptop}</span> {r.laptopName}</Text>}</Table.Td>
              <Table.Td><Text size="sm" fw={500}>{label(r.action)}</Text></Table.Td>
              <Table.Td c="dimmed" className="as-text">
                {r.subject && <Text span size="sm" c="var(--mantine-color-text)">{r.subject}</Text>}
                {r.subject && auditDetails(r, t) ? ' · ' : ''}
                {auditDetails(r, t)}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {!d && <ListSkeleton />}
      {d?.rows.length === 0 && (
        <Empty icon={<IconHistory size={34} strokeWidth={1.4} />} text={t(filtered ? 'audit.nothing' : 'common.none')}>
          {filtered && <Button size="xs" variant="light" onClick={clear}>{t('audit.clear')}</Button>}
        </Empty>
      )}
      {d && d.total > 0 && (
        <Group justify="space-between" pt="md" mt="auto">
          <Text size="xs" c="dimmed">{t('audit.count', { n: d.total })}</Text>
          {d.total > AUDIT_PAGE && <Pagination size="sm" total={Math.ceil(d.total / AUDIT_PAGE)} value={page} onChange={setPage} />}
        </Group>
      )}
    </>
  )
}

export default function SettingsPage(): JSX.Element {
  const { t } = useTranslation()
  const { settings, setSettings } = useSession()
  const [s, setS] = useState<PublicSettings | null>(settings)
  const [dirty, setDirty] = useState(false)
  // Each tab is drawn the first time it is opened, then kept: opening Settings draws one tab, not eight.
  const [tab, setTab] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('tab') ?? 'clinic')
  const [seen, setSeen] = useState<string[]>(() => [tab])
  // A link to another tab while Settings is open (the bell, a button) switches to it.
  const urlTab = useSearchParams()[0].get('tab')
  useEffect(() => {
    if (!urlTab) return
    setTab(urlTab)
    setSeen((p) => (p.includes(urlTab) ? p : [...p, urlTab]))
  }, [urlTab])
  useEffect(() => {
    if (!dirty) setS(settings)
  }, [settings, dirty])

  if (!s) return <Card withBorder className="fill"><ListSkeleton /></Card>
  // Really changed: typing and then deleting it again is no change (empty and "not set" count the same).
  const plain = (v: unknown): string => JSON.stringify(v === null || v === undefined ? '' : v)
  const changed = dirty && !!settings && (Object.keys(s) as (keyof PublicSettings)[]).some((k) => plain(s[k]) !== plain(settings[k]))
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
  const saveFirst = async (): Promise<void> => {
    if (dirty) await save()
  }

  return (
    <>
      <Title order={2} mb="md" className="page-title">{t('settings.title')}</Title>
      <Tabs className="fill fits" value={tab} onChange={(v) => {
        if (!v) return
        setTab(v)
        setSeen((p) => (p.includes(v) ? p : [...p, v]))
        document.querySelector('.page-scroll')?.scrollTo(0, 0)
      }}>
        <Card withBorder className="fill">
          <Tabs.List className="navbar">
            <Tabs.Tab value="clinic" leftSection={<IconBuildingHospital size={16} />}>{t('settings.clinic')}</Tabs.Tab>
            <Tabs.Tab value="receipts" leftSection={<IconReceipt size={16} />}>{t('settings.receipts')}</Tabs.Tab>
            <Tabs.Tab value="users" leftSection={<IconUsers size={16} />}>{t('settings.users')}</Tabs.Tab>
            <Tabs.Tab value="backup" leftSection={<IconDatabaseExport size={16} />}>{t('settings.backup')}</Tabs.Tab>
            <Tabs.Tab value="laptops" leftSection={<IconLaptop size={16} />}>{t('sync.tab')}</Tabs.Tab>
            <Tabs.Tab value="security" leftSection={<IconShieldLock size={16} />}>{t('settings.security')}</Tabs.Tab>
            <Tabs.Tab value="updates" leftSection={<IconCloudDownload size={16} />}>{t('settings.aboutUpdates')}</Tabs.Tab>
            <Tabs.Tab value="audit" leftSection={<IconHistory size={16} />}>{t('settings.audit')}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="clinic">{seen.includes('clinic') && <><ClinicTab s={s} patch={patch} /></>}</Tabs.Panel>
          <Tabs.Panel value="receipts">{seen.includes('receipts') && <><ReceiptsTab s={s} patch={patch} saveFirst={saveFirst} /></>}</Tabs.Panel>
          <Tabs.Panel value="users">{seen.includes('users') && <><UsersTab /></>}</Tabs.Panel>
          <Tabs.Panel value="backup">{seen.includes('backup') && <><BackupTab s={s} patch={patch} saveFirst={saveFirst} /></>}</Tabs.Panel>
          <Tabs.Panel value="laptops">{seen.includes('laptops') && <><LaptopsTab /></>}</Tabs.Panel>
          <Tabs.Panel value="security">{seen.includes('security') && <><SecurityTab s={s} patch={patch} /></>}</Tabs.Panel>
          <Tabs.Panel value="updates">{seen.includes('updates') && <><UpdatesTab /></>}</Tabs.Panel>
          <Tabs.Panel value="audit">{seen.includes('audit') && <><AuditTab /></>}</Tabs.Panel>
          <ChangesBar dirty={changed} onSave={save} onUndo={() => setDirty(false)} />
        </Card>
      </Tabs>
    </>
  )
}

/** "clinic-daily-20261218-034930.db" → its kind in words. */
function backupKind(name: string, t: (k: string) => string): string {
  const kind = /^clinic-([a-z]+)-/.exec(name)?.[1] ?? ''
  const known = ['daily', 'preupdate', 'preimport', 'prerestore', 'premigrate', 'presync', 'manual']
  return t(`backups.kinds.${known.includes(kind) ? kind : 'other'}`)
}

/** "clinic-daily-20261218-034930.db" → "2026-12-18 3:49 AM" (the time it was taken, local), or null. */
function backupTime(name: string): string | null {
  const m = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\d{2}/.exec(name)
  return m ? short(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`) : null
}
