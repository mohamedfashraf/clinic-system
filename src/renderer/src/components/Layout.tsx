import { AppCredit } from './AppFooter'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink as RouterLink, useLocation, useNavigate } from 'react-router-dom'
import {
  ActionIcon,
  Alert,
  AppShell,
  Avatar,
  Button,
  Group,
  Menu,
  NavLink,
  Progress,
  SegmentedControl,
  Text,
  TextInput,
  Tooltip,
  useMantineColorScheme
} from '@mantine/core'
import { Spotlight, spotlight } from '@mantine/spotlight'
import { useMediaQuery } from '@mantine/hooks'
import { Box as IconBox, Calendar as IconCalendar, BarChart3 as IconChartBar, LayoutDashboard as IconDashboard, Download as IconDownload, FileText as IconFileInvoice, KeyRound as IconKey, Lock as IconLock, LogOut as IconLogout, Moon as IconMoon, Plus as IconPlus, Search as IconSearch, Settings as IconSettings, Sun as IconSun, User as IconUser, Users as IconUsers } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PatientListRow, UpdaterStatus } from '@shared/types'
import { call, showError } from '../api'
import { setLang } from '../i18n'
import { useSession } from '../session'
import { ChangePasswordModal } from './common'

function useAutoLock(minutes: number, onLock: () => void): void {
  const last = useRef(Date.now())
  useEffect(() => {
    if (!minutes) return
    const bump = (): void => {
      last.current = Date.now()
    }
    const events = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart']
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const timer = setInterval(() => {
      if (Date.now() - last.current > minutes * 60_000) onLock()
    }, 15_000)
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump))
      clearInterval(timer)
    }
  }, [minutes, onLock])
}

export function LangSwitch(): JSX.Element {
  const { i18n } = useTranslation()
  return (
    <SegmentedControl
      size="xs"
      value={i18n.language}
      onChange={(v) => setLang(v as 'ar' | 'en')}
      data={[
        { value: 'ar', label: 'عربي' },
        { value: 'en', label: 'EN' }
      ]}
    />
  )
}

function UpdateBanner(): JSX.Element | null {
  const { t } = useTranslation()
  const [s, setS] = useState<UpdaterStatus>({ state: 'idle' })
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    call<UpdaterStatus>('updater:status').then(setS).catch(() => {})
    return window.api.on('updater:status', (d) => {
      setS(d as UpdaterStatus)
      setHidden(false)
    })
  }, [])
  if (hidden) return null
  if (s.state === 'available')
    return (
      <Alert color="blue" withCloseButton onClose={() => setHidden(true)} title={t('settings.updateAvailable', { version: s.version })}>
        {s.notes && (
          <Text size="sm" mb="xs" style={{ whiteSpace: 'pre-wrap' }} lineClamp={4}>
            {s.notes}
          </Text>
        )}
        <Button size="xs" leftSection={<IconDownload size={14} />} onClick={() => call('updater:download').catch(showError)}>
          {t('settings.download')}
        </Button>
      </Alert>
    )
  if (s.state === 'downloading')
    return (
      <Alert color="blue">
        <Text size="sm">{t('settings.downloading', { percent: s.percent })}</Text>
        <Progress value={s.percent} mt={6} />
      </Alert>
    )
  if (s.state === 'downloaded')
    return (
      <Alert color="teal" withCloseButton onClose={() => setHidden(true)} title={t('settings.updateReady', { version: s.version })}>
        <Button size="xs" color="teal" onClick={() => call('updater:install').catch(showError)}>
          {t('settings.restartInstall')}
        </Button>
      </Alert>
    )
  return null
}

function GlobalSearch(): JSX.Element {
  const { t } = useTranslation()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<PatientListRow[]>([])
  useEffect(() => {
    const h = setTimeout(() => {
      if (!q.trim()) return setRows([])
      call<{ rows: PatientListRow[] }>('patients:search', { q, limit: 10 })
        .then((r) => setRows(r.rows))
        .catch(() => {})
    }, 150)
    return () => clearTimeout(h)
  }, [q])
  return (
    <Spotlight
      query={q}
      onQueryChange={setQ}
      shortcut={['mod + K']}
      nothingFound={q.trim() ? t('common.none') : t('nav.searchHint')}
      // A light dim instead of the default full-screen blur (the blur made the app stutter).
      overlayProps={{ blur: 0, backgroundOpacity: 0.3 }}
      transitionProps={{ transition: 'fade', duration: 100 }}
      searchProps={{ leftSection: <IconSearch size={18} />, placeholder: t('nav.searchPlaceholder') }}
      filter={(_query, actions) => actions}
      actions={rows.map((p) => ({
        id: String(p.id),
        label: p.full_name,
        description: [p.file_no ? `#${p.file_no}` : '', p.phone ?? ''].filter(Boolean).join(' • '),
        leftSection: <IconUser size={18} />,
        onClick: () => nav(`/patients/${p.id}`)
      }))}
    />
  )
}

export default function Layout({ children }: { children: ReactNode }): JSX.Element {
  const { t } = useTranslation()
  const { user, isAdmin, settings, logout, status } = useSession()
  const { colorScheme, toggleColorScheme } = useMantineColorScheme()
  const [pwOpen, setPwOpen] = useState(false)
  const loc = useLocation()
  // The page area is its own scroll box, so in Arabic (RTL) its scrollbar sits on the left.
  const scroller = useRef<HTMLDivElement>(null)
  // Responsive: icon-only sidebar and smaller header on narrow windows.
  const narrow = useMediaQuery("(max-width: 1100px)") ?? false
  const tiny = useMediaQuery("(max-width: 900px)") ?? false

  // Every page opens at the top instead of keeping the previous page's scroll position.
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
  }, [loc.pathname])

  const lock = useCallback(() => void logout(), [logout])
  useAutoLock(settings?.autoLockMinutes ?? 15, lock)

  const links = [
    { to: '/', label: t('nav.dashboard'), icon: IconDashboard },
    { to: '/new', label: t('nav.newSale'), icon: IconPlus },
    { to: '/patients', label: t('nav.patients'), icon: IconUsers },
    { to: '/invoices', label: t('nav.invoices'), icon: IconFileInvoice },
    { to: '/inventory', label: t('nav.inventory'), icon: IconBox },
    { to: '/appointments', label: t('nav.appointments'), icon: IconCalendar },
    ...(isAdmin
      ? [
          { to: '/reports', label: t('nav.reports'), icon: IconChartBar },
          { to: '/settings', label: t('nav.settings'), icon: IconSettings }
        ]
      : [])
  ]

  const clinicName = settings ? (document.documentElement.lang === 'ar' && settings.clinicNameAr) || settings.clinicName : ''

  return (
    <AppShell header={{ height: 52 }} navbar={{ width: narrow ? 60 : 200, breakpoint: 0 }} padding={0}>
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flexShrink: 1 }}>
            {settings?.clinicLogo && <img src={settings.clinicLogo} style={{ height: 36, maxWidth: 90, objectFit: 'contain' }} />}
            <Text fw={700} size="lg" truncate="end" maw={tiny ? 160 : 320}>
              {clinicName || t('app.name')}
            </Text>
          </Group>
          <TextInput
            style={{ flex: 1, maxWidth: 380, minWidth: 120 }}
            mx="sm"
            readOnly
            leftSection={<IconSearch size={16} />}
            placeholder={t('nav.searchPlaceholder')}
            onClick={() => spotlight.open()}
            styles={{ input: { cursor: 'pointer' } }}
          />
          <Group gap="xs" wrap="nowrap">
            <LangSwitch />
            <Tooltip label={t('common.darkMode')}>
              <ActionIcon variant="default" onClick={toggleColorScheme}>
                {colorScheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
              </ActionIcon>
            </Tooltip>
            <Menu position="bottom-end" shadow="md">
              <Menu.Target>
                <Button variant="subtle" px={tiny ? 4 : undefined} leftSection={<Avatar size="sm" color="dark">{user?.displayName.slice(0, 1)}</Avatar>}>
                  {tiny ? null : user?.displayName}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>
                  {user?.username} · {user?.role === 'admin' ? t('settings.admin') : t('settings.staff')}
                </Menu.Label>
                <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setPwOpen(true)}>
                  {t('nav.changePassword')}
                </Menu.Item>
                <Menu.Item leftSection={<IconLock size={16} />} onClick={() => void logout()}>
                  {t('nav.lock')}
                </Menu.Item>
                <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={() => void logout()}>
                  {t('nav.logout')}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        <AppShell.Section grow>
          {links.map((l) => (
            <Tooltip key={l.to} label={l.label} position={document.documentElement.dir === "rtl" ? "left" : "right"} disabled={!narrow} withArrow openDelay={400} events={{ hover: true, focus: false, touch: false }}>
              <NavLink
                component={RouterLink}
                to={l.to}
                label={narrow ? null : l.label}
                aria-label={l.label}
                leftSection={<l.icon size={18} strokeWidth={1.6} />}
                active={l.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(l.to)}
                variant="filled"
                style={{ borderRadius: 6, marginBottom: 1, justifyContent: narrow ? "center" : undefined }}
                styles={narrow ? { section: { marginInline: 0 } } : undefined}
              />
            </Tooltip>
          ))}
        </AppShell.Section>
        <AppShell.Section>
          <AppCredit compact={narrow} />
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main>
        <div ref={scroller} className="page-scroll">
          <UpdateBanner />
          {children}
        </div>
      </AppShell.Main>
      <GlobalSearch />
      <ChangePasswordModal opened={pwOpen} onClose={() => setPwOpen(false)} />
    </AppShell>
  )
}
