import { useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import {
  Button,
  Card,
  Center,
  NavLink,
  NumberInput,
  Select,
  Table,
  Tabs,
  TextInput,
  type CSSVariablesResolver,
  type MantineColorsTuple,
  type VariantColorsResolver,
  createTheme,
  defaultVariantColorsResolver,
  DirectionProvider,
  Loader,
  localStorageColorSchemeManager,
  MantineProvider,
  useDirection,
  Badge,
  Progress,
  SegmentedControl,
  Drawer,
  Avatar,
  ThemeIcon,
  Chip,
  Modal,
  Tooltip,
  Notification,
  Stepper
} from '@mantine/core'
import { DateInput, DatePickerInput, DatesProvider } from '@mantine/dates'
import { IS_IOS, IS_PHONE } from './components/AppFooter'
import { Notifications } from '@mantine/notifications'
import { ModalsProvider } from '@mantine/modals'
import { useTranslation } from 'react-i18next'
import type { Page } from '@shared/access'
import { SessionProvider, useSession } from './session'
import Layout from './components/Layout'
import Setup from './pages/Setup'
import Login from './pages/Login'
import DevConsole from './pages/DevConsole'
import Dashboard from './pages/Dashboard'
import Patients from './pages/Patients'
import PatientProfile from './pages/PatientProfile'
import NewInvoice from './pages/NewInvoice'
import Invoices from './pages/Invoices'
import Receipts from './pages/Receipts'
import Inventory from './pages/Inventory'
import Appointments from './pages/Appointments'
import Reports from './pages/Reports'
import SettingsPage from './pages/Settings'

// Black / charcoal accent; in dark mode it turns off-white with black text (cssVars below).
const ink: MantineColorsTuple = ['#f5f5f5', '#e8e8e8', '#cfcfcf', '#b4b4b4', '#9c9c9c', '#8a8a8a', '#6e6e6e', '#4a4a4a', '#2b2b2b', '#111111']

// One neutral ramp per mode, with no blue in it: backgrounds, lines and the three text roles all come from here.
const gray: MantineColorsTuple = ['#fafafa', '#f4f4f5', '#ececee', '#e2e2e5', '#d3d3d7', '#adadb2', '#6b6b71', '#505055', '#37373b', '#222225']
const dark: MantineColorsTuple = ['#d6d6d8', '#b8b8bb', '#98989d', '#6a6a6f', '#414145', '#2b2b2e', '#1d1d1f', '#131314', '#0e0e0f', '#080809']

const cssVars: CSSVariablesResolver = () => ({
  variables: {},
  light: { '--ink-on': '#fff', '--mantine-color-default-border': '#e2e2e5' },
  dark: {
    '--ink-on': '#111',
    '--mantine-primary-color-contrast': '#111',
    ...Object.fromEntries(
      ['ink', 'dark'].flatMap((c) => [
        [`--mantine-color-${c}-filled`, '#ececee'],
        [`--mantine-color-${c}-filled-hover`, '#ffffff'],
        [`--mantine-color-${c}-light`, 'rgba(255, 255, 255, 0.08)'],
        [`--mantine-color-${c}-light-hover`, 'rgba(255, 255, 255, 0.12)'],
        [`--mantine-color-${c}-light-color`, '#d6d6d8']
      ])
    )
  }
})

// Text on a filled black/off-white control follows the mode.
const variantColors: VariantColorsResolver = (input) => {
  const r = defaultVariantColorsResolver(input)
  return input.variant === 'filled' && (input.color === 'ink' || input.color === 'dark') ? { ...r, color: 'var(--ink-on)' } : r
}

// Compact, dense UI: smaller controls, tighter tables and cards.
const theme = createTheme({
  colors: { ink, gray, dark },
  variantColorResolver: variantColors,
  radius: { sm: '12px' }, // ONE corner for cards, fields, buttons, menus and pop-ups (owner: one matching style)
  primaryColor: 'ink',
  primaryShade: { light: 9, dark: 7 },
  autoContrast: true,
  fontFamily: 'Cairo, "Segoe UI", Tahoma, sans-serif',
  headings: {
    fontWeight: '600',
    fontFamily: 'Cairo, "Segoe UI", Tahoma, sans-serif',
    sizes: { h2: { fontSize: '1.35rem' }, h3: { fontSize: '1.15rem' } }
  },
  defaultRadius: 'sm',
  // Whoever asked the device for less motion gets none.
  respectReducedMotion: true,
  components: {
    Button: Button.extend({ defaultProps: { size: 'sm', color: 'ink' } }),
    Table: Table.extend({ defaultProps: { verticalSpacing: 10, horizontalSpacing: 'sm', fz: 'sm' } }),
    TextInput: TextInput.extend({ defaultProps: { size: 'sm' } }),
    NumberInput: NumberInput.extend({ defaultProps: { size: 'sm' } }),
    Select: Select.extend({ defaultProps: { size: 'sm' } }),
    Tabs: Tabs.extend({ defaultProps: { color: 'ink' } }),
    NavLink: NavLink.extend({ styles: { root: { paddingBlock: 6 } } }),
    // One corner everywhere (12px, the theme's 'sm'); only small things are less round, so they never turn into pills or circles.
    Badge: Badge.extend({ defaultProps: { radius: 'calc(var(--cm-corner-small))', tt: 'none', color: 'ink' }, styles: { root: { fontWeight: 600 }, label: { overflow: 'visible' } } }),
    Progress: Progress.extend({ defaultProps: { radius: 'sm' } }),
    SegmentedControl: SegmentedControl.extend({ defaultProps: { radius: 'sm' } }),
    Avatar: Avatar.extend({ defaultProps: { radius: 'calc(var(--cm-corner-small))' } }),
    ThemeIcon: ThemeIcon.extend({ defaultProps: { radius: 'sm' } }),
    Chip: Chip.extend({ defaultProps: { radius: 'sm' } }),
    Card: Card.extend({ defaultProps: { padding: 'sm', radius: 'sm' } }),
    // Every pop-up opens in the middle of the window.
    // iPhone/iPad: they slide up like iOS sheets.
    Modal: Modal.extend({ defaultProps: { radius: 'sm', centered: true, zIndex: 250, transitionProps: IS_IOS ? { transition: 'slide-up', duration: 260, timingFunction: 'cubic-bezier(0.32, 0.72, 0, 1)' } : { transition: 'pop', duration: 150, timingFunction: 'cubic-bezier(0.2, 0.7, 0.2, 1)' } } }),
    // iPhone/iPad: side panels slide in from their side (Mantine picks it, also in Arabic), like the pop-ups.
    Drawer: Drawer.extend({ defaultProps: { transitionProps: IS_IOS ? { duration: 260, timingFunction: 'cubic-bezier(0.32, 0.72, 0, 1)' } : { transition: 'fade', duration: 120 } } }),
    Tooltip: Tooltip.extend({ defaultProps: { radius: 'var(--cm-corner-tip)' } }),
    Notification: Notification.extend({ defaultProps: { radius: 'sm' } }),
    Stepper: Stepper.extend({ defaultProps: { radius: 'sm' } }),
    // iPhone/iPad: the calendar opens as a pop-up in the middle instead of a small dropdown (that can run off the screen
    // or under the keyboard).
    DateInput: DateInput.extend({ defaultProps: IS_IOS ? { popoverProps: { withinPortal: true, position: 'bottom' } } : {} }),
    DatePickerInput: DatePickerInput.extend({ defaultProps: IS_IOS ? { dropdownType: 'modal' } : {} })
  }
})

const colorSchemeManager = localStorageColorSchemeManager({ key: 'cm.color-scheme' })

function DirectionSync(): null {
  const { i18n } = useTranslation()
  const { setDirection } = useDirection()
  useEffect(() => {
    setDirection(i18n.language === 'ar' ? 'rtl' : 'ltr')
  }, [i18n.language, setDirection])
  return null
}

/** Where someone without the dashboard starts: their first page. */
const HOME: [Page, string][] = [['patients', '/patients'], ['sale', '/new'], ['appointments', '/appointments'], ['invoices', '/invoices'], ['receipts', '/receipts'], ['inventory', '/inventory']]

function Gate(): JSX.Element {
  const { status, user, isAdmin, can } = useSession()
  if (!status)
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    )
  if (!status.isSetup) return <Setup />
  if (!user) return <Login />
  // The developer gets their own screens, and nothing of the clinic.
  if (user.dev) return <DevConsole />
  return (
    <Layout>
      <Routes>
        <Route path="/" element={can('dashboard') ? <Dashboard /> : <Navigate to={HOME.find(([p]) => can(p))?.[1] ?? '/none'} replace />} />
        {!HOME.some(([p]) => can(p)) && !can('dashboard') && <Route path="/none" element={<div />} />}
        {can('patients') && <Route path="/patients" element={<Patients />} />}
        {can('patients') && <Route path="/patients/:id" element={<PatientProfile />} />}
        {can('sale') && <Route path="/new" element={<NewInvoice />} />}
        {can('invoices') && <Route path="/invoices" element={<Invoices />} />}
        {can('receipts') && <Route path="/receipts" element={<Receipts />} />}
        {can('inventory') && <Route path="/inventory" element={<Inventory />} />}
        {can('appointments') && <Route path="/appointments" element={<Appointments />} />}
        {isAdmin && <Route path="/reports" element={<Reports />} />}
        {isAdmin && <Route path="/settings" element={<SettingsPage />} />}
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Layout>
  )
}

function Providers(): JSX.Element {
  const { i18n } = useTranslation()
  return (
    <DirectionProvider initialDirection={i18n.language === 'ar' ? 'rtl' : 'ltr'} detectDirection={false}>
      <MantineProvider theme={theme} cssVariablesResolver={cssVars} colorSchemeManager={colorSchemeManager} defaultColorScheme="light">
        <DirectionSync />
        <DatesProvider settings={{ locale: i18n.language, firstDayOfWeek: 6 }}>
          <ModalsProvider modalProps={{ centered: true, radius: 'sm', zIndex: 250 }}>
            {/* Messages: the top corner where the reading starts (right in English, left in Arabic); iPhone: the middle. */}
            <Notifications position={IS_PHONE ? 'top-center' : i18n.language === 'ar' ? 'top-left' : 'top-right'} limit={3} containerWidth={420} />
            <SessionProvider>
              <HashRouter>
                <Gate />
              </HashRouter>
            </SessionProvider>
          </ModalsProvider>
        </DatesProvider>
      </MantineProvider>
    </DirectionProvider>
  )
}

export default function App(): JSX.Element {
  return <Providers />
}
