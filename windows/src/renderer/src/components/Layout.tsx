import { hasUpdate, IS_IOS, UpdateCheck, useUpdater } from './AppFooter'
import { Swap } from './Swap'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink as RouterLink, useLocation, useNavigate } from 'react-router-dom'
import {
  ActionIcon,
  AppShell,
  Avatar,
  Box,
  Button,
  Group,
  Indicator,
  Menu,
  NavLink,
  SegmentedControl,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
  useMantineColorScheme
} from '@mantine/core'
import { Spotlight, spotlight } from '@mantine/spotlight'
import { useMediaQuery } from '@mantine/hooks'
import { Box as IconBox, Calendar as IconCalendar, BarChart3 as IconChartBar, LayoutDashboard as IconDashboard, Download as IconDownload, FileText as IconFileInvoice, KeyRound as IconKey, Lock as IconLock, LogOut as IconLogout, Menu as IconMore, ChevronDown as IconChevronDown, ChevronLeft as IconChevronLeft, ChevronRight as IconChevronRight, Moon as IconMoon, Plus as IconPlus, Search as IconSearch, Settings as IconSettings, Sun as IconSun, User as IconUser, Users as IconUsers, Receipt as IconReceiptNav } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PatientListRow } from '@shared/types'
import { call, showError } from '../api'
import { watchScrollHints } from '../scroll-hint'
import { CrashGuard } from '../exceptions'
import { patientLine } from '../format'
import { setLang } from '../i18n'
import { useSession } from '../session'
import { ChangePasswordModal } from './common'
import { HelloIcon, HelloModal, LOCKED, useHello, usesHello } from './HelloLogin'
import { notifications } from '@mantine/notifications'
import { toast } from '../toast'
import { NoticeBell } from './NoticeBell'
import { UpdateNudge } from './UpdateNudge'
import { SyncBadge, useSync } from './SyncBadge'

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

/** iPhone/iPad have no Ctrl+K to mention. */
const searchText = (s: string): string => (IS_IOS ? s.replace(' (Ctrl+K)', '') : s)

export function LangSwitch(): JSX.Element {
  const { i18n } = useTranslation()
  return (
    <SegmentedControl
      className="lang-switch"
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

/** Top bar: one quiet button that switches to the other language (it shows that language's name). */
function LangButton(): JSX.Element {
  const { t, i18n } = useTranslation()
  const other = i18n.language === 'ar' ? 'en' : 'ar'
  return (
    <Tooltip label={t('nav.language')}>
      <ActionIcon variant="default" className="topbar-lang" aria-label={t('nav.language')} onClick={() => setLang(other)}>
        {other === 'en' ? 'EN' : 'عربي'}
      </ActionIcon>
    </Tooltip>
  )
}

/** Opening the search, the top bar's search box flies to the middle and becomes the search window (owner: one box,
 *  never two): the window starts exactly where the box is, as wide as it, and moves and widens to its place while the
 *  box hides. Closing reverses the move. Without a box in the top bar (iPhone) it simply appears. */
/** What a close left behind (its held end frames, the search field's sizes), so a quick reopen starts clean. */
function clearFlight(): void {
  for (const el of document.querySelectorAll<HTMLElement>('.mantine-Spotlight-content, .mantine-Spotlight-search, .mantine-Spotlight-content .mantine-Input-section, .mantine-Spotlight-content .mantine-Input-section svg')) {
    el.getAnimations().forEach((a) => a.cancel())
  }
  const search = document.querySelector<HTMLElement>('.mantine-Spotlight-search')
  if (search) for (const p of ['--cm-spotlight-input-height', '--input-height', '--input-size']) search.style.removeProperty(p)
}

function flyFromField(): void {
  const root = document.documentElement
  root.classList.remove('sp-back')
  clearFlight()
  const f = document.querySelector<HTMLElement>('.topbar-search .mantine-Input-input')
  if (!f || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  root.classList.add('sp-fly')
  const go = (tries: number): void => {
    const c = document.querySelector<HTMLElement>('.mantine-Spotlight-content')
    if (!c) return void (tries > 0 && requestAnimationFrame(() => go(tries - 1)))
    clearFlight()
    const a = f.getBoundingClientRect()
    const b = c.getBoundingClientRect()
    c.animate(
      [
        { transform: `translate(${a.left + a.width / 2 - (b.left + b.width / 2)}px, ${a.top - b.top}px)`, width: a.width + 'px', flexBasis: a.width + 'px' },
        { transform: 'translate(0, 0)', width: b.width + 'px', flexBasis: b.width + 'px' }
      ],
      { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
    )
  }
  requestAnimationFrame(() => go(10))
}

/** Closing: the reverse (owner: it should go back with the same move). The window shrinks and moves into the top-bar box,
 *  its results fade first, and the box shows again once it has landed. */
const BACK_MS = 220
function flyToField(): void {
  const root = document.documentElement
  const f = document.querySelector<HTMLElement>('.topbar-search .mantine-Input-input')
  if (!f || matchMedia('(prefers-reduced-motion: reduce)').matches) return void root.classList.remove('sp-fly', 'sp-back')
  root.classList.add('sp-back')
  requestAnimationFrame(() => {
    const c = document.querySelector<HTMLElement>('.mantine-Spotlight-content')
    if (!root.classList.contains('sp-back')) return // reopened before this frame: nothing to close
    if (!f.isConnected || !c) return void root.classList.remove('sp-fly', 'sp-back')
    const a = f.getBoundingClientRect()
    const b = c.getBoundingClientRect()
    const motion: KeyframeAnimationOptions = { duration: BACK_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
    c.animate(
      [
        { transform: 'translate(0, 0)', width: b.width + 'px', flexBasis: b.width + 'px', height: b.height + 'px' },
        { transform: `translate(${a.left + a.width / 2 - (b.left + b.width / 2)}px, ${a.top - b.top}px)`, width: a.width + 'px', flexBasis: a.width + 'px', height: a.height + 'px' }
      ],
      motion
    )
    const search = document.querySelector<HTMLElement>('.mantine-Spotlight-search')
    if (search) {
      const from = getComputedStyle(search)
      const to = getComputedStyle(f)
      search.style.setProperty('--cm-spotlight-input-height', from.height)
      search.style.setProperty('--input-height', 'var(--cm-spotlight-input-height)')
      search.style.setProperty('--input-size', 'var(--cm-spotlight-input-height)')
      search.animate(
        [
          { '--cm-spotlight-input-height': from.height, fontSize: from.fontSize, lineHeight: from.lineHeight, paddingInlineStart: from.paddingInlineStart, paddingInlineEnd: from.paddingInlineEnd },
          { '--cm-spotlight-input-height': to.height, fontSize: to.fontSize, lineHeight: to.lineHeight, paddingInlineStart: to.paddingInlineStart, paddingInlineEnd: to.paddingInlineEnd }
        ],
        motion
      )
      const section = search.parentElement?.querySelector<HTMLElement>('.mantine-Input-section')
      const fieldSection = f.parentElement?.querySelector<HTMLElement>('.mantine-Input-section')
      if (section && fieldSection) {
        const fromSection = section.getBoundingClientRect()
        const toSection = fieldSection.getBoundingClientRect()
        section.animate(
          [{ width: `${fromSection.width}px`, height: `${fromSection.height}px` }, { width: `${toSection.width}px`, height: `${toSection.height}px` }],
          motion
        )
        const icon = section.querySelector<SVGElement>('svg')
        const fieldIcon = fieldSection.querySelector<SVGElement>('svg')
        if (icon && fieldIcon) {
          const fromIcon = icon.getBoundingClientRect()
          const toIcon = fieldIcon.getBoundingClientRect()
          icon.animate(
            [{ width: `${fromIcon.width}px`, height: `${fromIcon.height}px` }, { width: `${toIcon.width}px`, height: `${toIcon.height}px` }],
            motion
          )
        }
      }
    }
  })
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
      // Shows at once and stays solid while closing: it flies in from the top-bar box and back into it (flyFromField, flyToField).
      transitionProps={{
        transition: { in: { opacity: 1 }, out: { opacity: 1 }, transitionProperty: 'opacity' },
        duration: BACK_MS,
        exitDuration: BACK_MS,
        onExited: () => {
          clearFlight()
          document.documentElement.classList.remove('sp-fly', 'sp-back')
        }
      }}
      // Near the top, never in the middle: on iPhone/iPad the keyboard covers the lower half (the list of patients stops
      // above it, .mantine-Spotlight-actionsList in styles.css).
      centered={false}
      yOffset={80}
      onSpotlightOpen={flyFromField}
      onSpotlightClose={flyToField}
      searchProps={{ leftSection: <IconSearch size={18} />, placeholder: searchText(t('nav.searchPlaceholder')) }}
      filter={(_query, actions) => actions}
      actions={rows.map((p) => ({
        id: String(p.id),
        label: p.full_name,
        description: patientLine(p),
        leftSection: <IconUser size={18} />,
        onClick: () => nav(`/patients/${p.id}`)
      }))}
    />
  )
}

export default function Layout({ children }: { children: ReactNode }): JSX.Element {
  const { t } = useTranslation()
  const { user, isAdmin, can, settings, logout, status } = useSession()
  const { colorScheme, toggleColorScheme } = useMantineColorScheme()
  const [pwOpen, setPwOpen] = useState(false)
  const [helloOpen, setHelloOpen] = useState(false)
  const loc = useLocation()
  const sync = useSync()
  const syncOn = !!sync?.on
  // The page area is its own scroll box, so in Arabic (RTL) its scrollbar sits on the left.
  const scroller = useRef<HTMLDivElement>(null)
  // Responsive: icon-only sidebar and smaller header on narrow windows.
  const narrow = useMediaQuery("(max-width: 1100px)") ?? false
  const tiny = useMediaQuery("(max-width: 900px)") ?? false
  // iPhone (the iOS app only; the Windows window is never this narrow): tab bar at the bottom instead of the side bar,
  // and a slim top bar with the language and dark mode inside the user menu.
  const phoneQuery = useMediaQuery("(max-width: 760px)") ?? false
  const phone = IS_IOS && phoneQuery
  // iPad held upright (owner): the pages go in a bar at the bottom too, like on the iPhone, so the page keeps the width.
  const upright = useMediaQuery('(orientation: portrait)') ?? false
  const bottomBar = IS_IOS && (phoneQuery || upright)
  // Side menu: a strip of icons, or open with names and groups. It takes its own room (the page moves over), never
  // covers the page. ☰ switches and the choice is remembered on this device. Folded or open, it floats as a rounded card.
  const [navPref, setNavPref] = useState<string | null>(() => localStorage.getItem('cm.nav-open'))
  // Open on normal screens; a narrow one (iPad held upright, a small window) starts folded so the page keeps its room.
  const roomy = useMediaQuery('(min-width: 1000px)', true, { getInitialValueInEffect: false }) ?? true
  const navOpen = navPref === null ? roomy : navPref === '1'
  const toggleNav = (): void => {
    const v = navOpen ? '0' : '1'
    localStorage.setItem('cm.nav-open', v)
    setNavPref(v)
  }
  const [updater] = useUpdater()

  // iPhone: tables are shown as list rows; each cell gets its column name so the row can say what each value is.
  useEffect(() => {
    if (!phone || !scroller.current) return
    const box = scroller.current
    const label = (): void => {
      for (const table of box.querySelectorAll('table')) {
        const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '')
        for (const tr of table.querySelectorAll('tbody tr')) {
          ;[...tr.children].forEach((td, i) => {
            const l = heads[i] ?? ''
            if ((td as HTMLElement).dataset.label !== l) (td as HTMLElement).dataset.label = l
            // A name without a value (or only "—") says nothing: the cell is left out of the row.
            const text = td.textContent?.trim() ?? ''
            td.toggleAttribute('data-empty', (!text || text === '—') && !td.querySelector('button, svg, img, input, a'))
          })
        }
      }
    }
    label()
    const mo = new MutationObserver(label)
    mo.observe(box, { childList: true, characterData: true, subtree: true })
    return () => mo.disconnect()
  }, [phone])
  // The search sits in the exact middle of the window (owner): it is as wide as fits between the wider of the two sides
  // (the clinic name, the buttons on the right), measured here as --topbar-side.
  useEffect(() => {
    const row = document.querySelector<HTMLElement>('.topbar-row')
    if (!row) return
    const measure = (): void => {
      const kids = [...row.children].filter((x) => !x.classList.contains('topbar-search')) as HTMLElement[]
      const side = Math.max(0, ...[kids[0], kids[kids.length - 1]].filter(Boolean).map((k) => k.getBoundingClientRect().width))
      document.documentElement.style.setProperty('--topbar-side', Math.ceil(side) + 'px')
    }
    measure()
    const ro = new ResizeObserver(measure)
    for (const k of row.children) ro.observe(k)
    return () => ro.disconnect()
  }, [phone])
  // A small bouncing arrow wherever there is more to scroll to (scroll-hint.ts).
  useEffect(() => watchScrollHints(), [])

  // iPhone/iPad: a row of tabs that does not fit scrolls sideways; the chosen tab is always brought into view.
  useEffect(() => {
    const box = scroller.current
    if (!IS_IOS || !box) return
    const show = (tab: Element | null | undefined, behavior: ScrollBehavior): void => {
      const list = tab?.closest('.mantine-Tabs-list')
      if (!tab || !list) return
      const a = tab.getBoundingClientRect()
      const b = list.getBoundingClientRect()
      list.scrollBy({ left: a.left + a.width / 2 - b.left - b.width / 2, behavior })
    }
    const click = (e: Event): void => show((e.target as Element).closest?.('.mantine-Tabs-tab'), 'smooth')
    const first = setTimeout(() => box.querySelectorAll('.mantine-Tabs-tab[data-active]').forEach((x) => show(x, 'instant')), 150)
    box.addEventListener('click', click)
    return () => {
      clearTimeout(first)
      box.removeEventListener('click', click)
    }
  }, [loc.pathname, loc.search])

  // The top bar blends into the page; once the page is scrolled, a thin line under the bar shows where the page goes under.
  useEffect(() => {
    const box = scroller.current
    if (!box) return
    const bar = document.querySelector('.topbar')
    const mark = (): void => void bar?.toggleAttribute('data-scrolled', box.scrollTop > 2)
    mark()
    box.addEventListener('scroll', mark, { passive: true })
    return () => box.removeEventListener('scroll', mark)
  }, [loc.pathname])

  // Every page opens at the top instead of keeping the previous page's scroll position.
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
  }, [loc.pathname])

  // Locked for being idle: the login screen asks for the fingerprint as soon as someone is back (HelloLogin.tsx).
  const lock = useCallback(() => {
    if (user) sessionStorage.setItem(LOCKED, user.username)
    void logout()
  }, [logout, user])

  // Fingerprint / face login: its state in the menu, and offered once per person on a device that has it.
  const [hello, reloadHello] = useHello()
  const helloOn = usesHello(hello, user?.username ?? '')
  useEffect(() => {
    if (!hello?.kind || !user || helloOn) return
    const key = `cm-hello-offered:${user.username.toLowerCase()}`
    if (localStorage.getItem(key)) return
    const h = setTimeout(() => {
      localStorage.setItem(key, '1')
      toast({
        id: 'hello-offer',
        kind: 'info',
        life: 15000,
        title: t('hello.offer', { how: t(`hello.kind.${hello.kind}`) }),
        text: (
          <Button size="compact-sm" mt={6} onClick={() => { notifications.hide('hello-offer'); setHelloOpen(true) }}>{t('hello.turnOn')}</Button>
        )
      })
    }, 2000)
    return () => clearTimeout(h)
  }, [hello, user, helloOn, t])
  useAutoLock(settings?.autoLockMinutes ?? 15, lock)
  // Pages fit the screen on a laptop or iPad (only their tables scroll); an iPhone or a very short window scrolls
  // the whole page, so nothing is ever cut off.
  useEffect(() => {
    const fit = (): void => void document.documentElement.classList.toggle('fit', !phone && window.innerHeight >= 560)
    fit()
    window.addEventListener('resize', fit)
    return () => {
      window.removeEventListener('resize', fit)
      document.documentElement.classList.remove('fit')
    }
  }, [phone])

  const pages = [
    { page: 'dashboard', to: '/', label: t('nav.dashboard'), icon: IconDashboard },
    { page: 'sale', to: '/new', label: t('nav.newSale'), icon: IconPlus },
    { page: 'patients', to: '/patients', label: t('nav.patients'), icon: IconUsers },
    { page: 'invoices', to: '/invoices', label: t('nav.invoices'), icon: IconFileInvoice },
    { page: 'receipts', to: '/receipts', label: t('nav.receipts'), icon: IconReceiptNav },
    { page: 'inventory', to: '/inventory', label: t('nav.inventory'), icon: IconBox },
    { page: 'appointments', to: '/appointments', label: t('nav.appointments'), icon: IconCalendar }
  ] as const
  const links = [
    ...pages.filter((l) => can(l.page)),
    ...(isAdmin
      ? [
          { to: '/reports', label: t('nav.reports'), icon: IconChartBar },
          { to: '/settings', label: t('nav.settings'), icon: IconSettings }
        ]
      : [])
  ]

  const tipSide = document.documentElement.dir === 'rtl' ? 'left' : 'right'
  const GROUPS = [
    { key: 'today', to: ['/', '/appointments', '/patients'] },
    { key: 'money', to: ['/invoices', '/receipts'] },
    { key: 'clinic', to: ['/inventory', '/reports'] }
  ]
  const groups = GROUPS.map((g) => ({ key: g.key, links: links.filter((l) => g.to.includes(l.to)) })).filter((g) => g.links.length)
  const settingsLink = links.find((l) => l.to === '/settings')
  const navItem = (l: (typeof links)[number]): JSX.Element => (
    <Tooltip key={l.to} label={l.label} position={tipSide} disabled={navOpen} withArrow openDelay={400} events={{ hover: true, focus: false, touch: false }}>
      <NavLink
        component={RouterLink}
        to={l.to}
        label={navOpen ? l.label : null}
        aria-label={l.label}
        leftSection={<l.icon size={18} strokeWidth={1.6} />}
        active={isActive(l.to)}
        className="sidenav-link"
      />
    </Tooltip>
  )
  const isActive = (to: string): boolean => (to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(to))
  // Phone tab bar: the first four pages, the rest under "More" (or all of them when they fit).
  const TAB_FIRST = ['/', '/new', '/patients', '/appointments']
  const ordered = [...links].sort((a, b) => (TAB_FIRST.indexOf(a.to) + 1 || 99) - (TAB_FIRST.indexOf(b.to) + 1 || 99))
  // An iPhone has room for 5 tabs, an upright iPad for 8; the rest go under More.
  const cap = phone ? 5 : 8
  const tabs = ordered.length <= cap ? ordered : ordered.slice(0, cap - 1)
  const more = ordered.length <= cap ? [] : ordered.slice(cap - 1)

  const clinicName = settings ? (document.documentElement.lang === 'ar' && settings.clinicNameAr) || settings.clinicName : ''

  return (
    <AppShell
      // iPhone/iPad: both bars also cover the area behind the clock and the home bar (styles.css, --sat and --sab).
      header={{ height: IS_IOS ? `calc(${phone ? 48 : 52}px + var(--sat))` : 52 }}
      navbar={bottomBar ? undefined : { width: navOpen ? 240 : 76, breakpoint: 0 }}
      footer={bottomBar ? { height: 'calc(56px + var(--sab))' } : undefined}
      padding={0}
    >
      <AppShell.Header className="topbar">
        <Group h="100%" px={phone ? 'sm' : 'md'} justify="space-between" wrap="nowrap" className="topbar-row">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flexShrink: 1 }}>
            {settings?.clinicLogo && <img src={settings.clinicLogo} style={{ height: 36, maxWidth: 90, objectFit: 'contain' }} />}
            <Text fw={600} size={phone ? 'md' : 'lg'} truncate="end" maw={phone ? 150 : tiny ? 160 : 320}>
              {clinicName || t('app.name')}
            </Text>
          </Group>
          {(phone || !can('patients')) && <div style={{ flex: 1 }} />}
          {/* The search sits in the middle of the window, whatever the width of the things on either side (styles.css). */}
          {!phone && can('patients') && <TextInput
            className="topbar-search"
            readOnly
            leftSection={<IconSearch size={16} />}
            placeholder={searchText(t('nav.searchPlaceholder'))}
            onClick={() => spotlight.open()}
            styles={{ input: { cursor: 'pointer' } }}
          />}
          <Group gap="xs" wrap="nowrap">
            {phone && can('patients') && (
              <ActionIcon variant="default" size="lg" aria-label={t('nav.search')} onClick={() => spotlight.open()}>
                <IconSearch size={18} />
              </ActionIcon>
            )}
            <SyncBadge tiny={tiny} s={sync} />
            <UpdateNudge />
            {(can('inventory') || can('sale')) && <NoticeBell />}
            {!phone && <LangButton />}
            {!phone && (
              <Tooltip label={t('common.darkMode')}>
                <ActionIcon variant="default" onClick={toggleColorScheme} aria-label={t('common.darkMode')}>
                  <Swap k={colorScheme}>{colorScheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}</Swap>
                </ActionIcon>
              </Tooltip>
            )}
            {!phone && <div className="topbar-rule" />}
            {/* The menu opens under the user button, at its edge. */}
            <Menu position="bottom-end" shadow="md" width={230} offset={4}>
              <Menu.Target>
                <Button variant="subtle" className="topbar-user" justify="flex-start" px={tiny ? 4 : undefined} rightSection={tiny || phone ? undefined : <IconChevronDown size={14} />} leftSection={
                  // iPhone: there is no side menu, so a dot says that this menu has the update button.
                  <Indicator disabled={!bottomBar || !hasUpdate(updater)} color="red" size={9} offset={3}>
                    <Avatar size="sm" color="dark">{user?.displayName.slice(0, 1)}</Avatar>
                  </Indicator>
                }>
                  {tiny ? null : user?.displayName}
                </Button>
              </Menu.Target>
              <Menu.Dropdown miw={phone ? 220 : undefined}>
                {phone && (
                  <>
                    <Menu.Label>{user?.displayName}</Menu.Label>
                    <Box px="sm" pb={6}>
                      <LangSwitch />
                    </Box>
                    <Menu.Item leftSection={<Swap k={colorScheme}>{colorScheme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}</Swap>} onClick={toggleColorScheme}>
                      {t('common.darkMode')}
                    </Menu.Item>
                    <Menu.Divider />
                  </>
                )}
                {/* No side menu (iPhone, upright iPad): the update button is here. */}
                {bottomBar && hasUpdate(updater) && <Box px="sm" pt={phone ? 0 : 8} pb={8}><UpdateCheck onlyNews /></Box>}
                <Menu.Label>
                  {user?.username} · {user?.role === 'admin' ? t('settings.admin') : user?.dev ? t('settings.dev') : user?.access ? t('settings.custom') : t('settings.staff')}
                </Menu.Label>
                <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setPwOpen(true)}>
                  {t('nav.changePassword')}
                </Menu.Item>
                <Menu.Item leftSection={<HelloIcon kind={hello?.kind} />} rightSection={hello?.kind ? <Text size="xs" c="dimmed">{t(helloOn ? 'hello.on' : 'hello.off')}</Text> : undefined} onClick={() => setHelloOpen(true)} style={{ whiteSpace: 'nowrap' }}>
                  {t('hello.menu')}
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

      {bottomBar && (
        <AppShell.Footer className="tabbar">
          <Group h="100%" gap={0} wrap="nowrap" justify="space-around">
            {tabs.map((l) => (
              <UnstyledButton key={l.to} component={RouterLink} to={l.to} className="tab" data-active={isActive(l.to) || undefined} aria-label={l.label}>
                <l.icon size={22} strokeWidth={isActive(l.to) ? 2.2 : 1.7} />
                <span>{l.to === '/new' ? t('nav.newShort') : l.label}</span>
              </UnstyledButton>
            ))}
            {more.length > 0 && (
              <Menu position="top-end" shadow="md" offset={6} width={220}>
                <Menu.Target>
                  <UnstyledButton className="tab" data-active={more.some((l) => isActive(l.to)) || undefined} aria-label={t('nav.more')}>
                    <IconMore size={22} strokeWidth={1.7} />
                    <span>{t('nav.more')}</span>
                  </UnstyledButton>
                </Menu.Target>
                <Menu.Dropdown>
                  {more.map((l) => (
                    <Menu.Item key={l.to} component={RouterLink} to={l.to} leftSection={<l.icon size={18} strokeWidth={1.7} />} fw={isActive(l.to) ? 600 : undefined}>
                      {l.label}
                    </Menu.Item>
                  ))}
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        </AppShell.Footer>
      )}

      {!bottomBar && <AppShell.Navbar className="sidenav" data-open={navOpen || undefined}>
        {/* A small tab on the menu's outer edge, level with the first separator: folds the menu to icons or opens it. Its arrow
            points the way the menu will move (mirrored in Arabic). */}
        <Tooltip label={t(navOpen ? 'nav.hideNames' : 'nav.showNames')} position={tipSide} withArrow openDelay={400} events={{ hover: true, focus: false, touch: false }}>
          <UnstyledButton className="sidenav-edge" onClick={toggleNav} aria-label={t(navOpen ? 'nav.hideNames' : 'nav.showNames')} aria-expanded={navOpen}>
            {navOpen === (tipSide === 'left') ? <IconChevronRight size={16} strokeWidth={2} /> : <IconChevronLeft size={16} strokeWidth={2} />}
          </UnstyledButton>
        </Tooltip>
        <AppShell.Section>
          {can('sale') && (
            <Tooltip label={t('nav.newSale')} position={tipSide} disabled={navOpen} withArrow openDelay={400} events={{ hover: true, focus: false, touch: false }}>
              <Button component={RouterLink} to="/new" className="sidenav-new" aria-label={t('nav.newSale')} fullWidth leftSection={navOpen ? <IconPlus size={20} /> : undefined}>
                {navOpen ? t('nav.newSale') : <IconPlus size={20} />}
              </Button>
            </Tooltip>
          )}
        </AppShell.Section>
        <AppShell.Section grow className="sidenav-pages">
          {groups.map((g) => (
            <div key={g.key} className="sidenav-group">
              {navOpen ? <div className="sidenav-label">{t(`nav.group.${g.key}`)}</div> : <div className="sidenav-rule" />}
              {g.links.map((l) => navItem(l))}
            </div>
          ))}
        </AppShell.Section>
        <AppShell.Section>
          {/* A new version is offered here, quietly; nothing downloads until it is clicked. */}
          <Box mb={6} className="sidenav-update">
            <UpdateCheck onlyNews icon={!navOpen} />
          </Box>
          {settingsLink && navItem(settingsLink)}
        </AppShell.Section>
      </AppShell.Navbar>}

      <AppShell.Main>
        <div ref={scroller} className="page-scroll">
          {/* A page that breaks shows a reload message; the menu stays, and opening another page tries again. */}
          <CrashGuard resetKey={loc.pathname}>{children}</CrashGuard>
        </div>
      </AppShell.Main>
      {can('patients') && <GlobalSearch />}
      <ChangePasswordModal opened={pwOpen} onClose={() => setPwOpen(false)} />
      <HelloModal opened={helloOpen} onClose={() => { setHelloOpen(false); void reloadHello() }} />
    </AppShell>
  )
}
