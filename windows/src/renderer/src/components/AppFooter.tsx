import { useEffect, useState } from 'react'
import { Anchor, Box, Button, Group, Text, Tooltip } from '@mantine/core'
import { CircleCheck, Download, Github, RefreshCw, RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { UpdaterStatus } from '@shared/types'
import { call, showError } from '../api'
import { useSession } from '../session'

export const AUTHOR = 'mohamedfashraf'

/** The iPhone/iPad app (updates are handed to SideStore, see main/updater-ios.ts). */
export const IS_IOS = window.api?.platform === 'ios'
/** An iPhone (not an iPad): phone layout, bottom sheets, date pickers in a pop-up. */
export const IS_PHONE = IS_IOS && Math.min(screen.width, screen.height) < 700

/** "v0.1.0  mohamedfashraf" (links to the GitHub profile). The release date is in Settings > About. */
export function AppCredit({ compact }: { compact?: boolean }): JSX.Element {
  const { status } = useSession()
  return (
    <Group gap={6} justify="center" wrap="wrap">
      <Text size="xs" c="dimmed">
        v{status?.version}
      </Text>
      <Anchor size="xs" c="dimmed" onClick={() => call('app:openAuthor').catch(showError)} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
        <Github size={12} />
        {!compact && AUTHOR}
      </Anchor>
    </Group>
  )
}

const mb = (bytes: number): string => (bytes / 1048576).toFixed(0)

/** What the updater is doing now. */
export function useUpdater(): [UpdaterStatus, (s: UpdaterStatus) => void] {
  const [u, setU] = useState<UpdaterStatus>({ state: 'idle' })
  useEffect(() => {
    call<UpdaterStatus>('updater:status').then(setU).catch(() => {})
    return window.api.on('updater:status', (d) => setU(d as UpdaterStatus))
  }, [])
  return [u, setU]
}

/** Download speed, short: "850 KB/s", "5.2 MB/s", "12 MB/s". Nothing before the first measurement. */
function speed(bytes: number): string {
  if (!(bytes > 0)) return ''
  const m = bytes / 1024 / 1024
  return m < 0.95 ? `${Math.max(1, Math.round(bytes / 1024))} KB/s` : `${m < 9.95 ? m.toFixed(1) : Math.round(m)} MB/s`
}

/** Time left of the download, at the speed so far: "40 s left", "3 min left". */
function left(bytes: number, perSecond: number, t: (k: string, o?: Record<string, number>) => string): string {
  if (!(perSecond > 0) || !(bytes > 0)) return ''
  const s = Math.ceil(bytes / perSecond)
  return s < 60 ? t('settings.leftSec', { n: Math.max(5, Math.ceil(s / 5) * 5) }) : t('settings.leftMin', { n: Math.ceil(s / 60) })
}

/** A new version waits to be installed. */
export const hasUpdate = (u: UpdaterStatus): boolean => u.state === 'available' || u.state === 'downloading' || u.state === 'downloaded'

/**
 * The one update control. It keeps the same size in every step and only moves on when clicked:
 * Check for updates -> Update to X -> (fills up while downloading) -> Restart to update.
 * iPhone/iPad: Update to X -> SideStore opens and installs it.
 * `steady` (About page): "You have the latest version" stays, also after the silent check.
 * `onlyNews`: show nothing unless there is an update (sidebar). `icon`: icon-only sidebar.
 */
export function UpdateCheck({ onlyNews, icon, steady }: { onlyNews?: boolean; icon?: boolean; steady?: boolean }): JSX.Element | null {
  const { t } = useTranslation()
  const [u, setU] = useUpdater()
  // "Up to date" and errors answer a click; they never appear by themselves.
  const [asked, setAsked] = useState(false)
  const [handing, setHanding] = useState(false)
  useEffect(() => {
    if (u.state !== 'not-available') return
    const h = setTimeout(() => setAsked(false), 4000)
    return () => clearTimeout(h)
  }, [u])

  const news = hasUpdate(u)
  if (onlyNews && !news) return null

  const ok = (asked || steady) && u.state === 'not-available'
  const busy = u.state === 'checking' || u.state === 'downloading'
  const pct = u.state === 'downloading' ? Math.max(0, Math.min(100, u.percent)) : 0
  const text =
    u.state === 'available' ? t('settings.updateTo', { version: u.version })
    : u.state === 'downloading' ? [`${Math.floor(pct)}%`, speed(u.bytesPerSecond), left(u.total - u.transferred, u.bytesPerSecond, t)].filter(Boolean).join(' · ')
    : u.state === 'downloaded' ? t('settings.restartToUpdate', { version: u.version })
    : u.state === 'checking' ? t('settings.checking')
    : ok ? t('settings.upToDate')
    : t('settings.checkUpdates')
  const Icon = news ? (u.state === 'downloaded' ? RotateCcw : Download) : ok ? CircleCheck : RefreshCw

  const click = (): void => {
    if (busy) return
    if (u.state === 'available') {
      setHanding(IS_IOS) // the backup before SideStore opens
      call('updater:download').catch(showError).finally(() => setHanding(false))
    }
    else if (u.state === 'downloaded') call('updater:install').catch(showError)
    else {
      setAsked(true)
      call<UpdaterStatus>('updater:check').then(setU).catch(showError)
    }
  }
  const filled = u.state === 'available' || u.state === 'downloaded'
  return (
    <Group gap="xs" wrap="nowrap">
      <Tooltip label={text} disabled={!icon} position="right" withArrow>
        <Button
          size="xs"
          // As wide as its words: never cut off.
          w={icon || onlyNews ? '100%' : 'auto'}
          miw={icon || onlyNews ? undefined : 210}
          px={icon ? 0 : 8}
          variant={filled ? 'filled' : 'default'}
          aria-label={text}
          loading={handing}
          onClick={click}
          style={{
            flexShrink: 0,
            cursor: busy ? 'default' : undefined,
            // While downloading the button itself fills up.
            ...(u.state === 'downloading' && {
              backgroundImage: 'linear-gradient(var(--mantine-color-default-border), var(--mantine-color-default-border))',
              backgroundRepeat: 'no-repeat',
              backgroundSize: `${pct}% 100%`,
              backgroundPosition: document.documentElement.dir === 'rtl' ? 'right' : 'left',
              transition: 'background-size 0.3s linear'
            })
          }}
        >
          {icon ? (
            u.state === 'downloading' ? <span className="num">{Math.floor(pct)}%</span> : <Icon size={15} />
          ) : (
            <Group gap={8} wrap="nowrap">
              {/* Downloading: the filling button says it already, and the numbers need the room. */}
              {u.state !== 'downloading' && <Icon size={14} className={u.state === 'checking' ? 'cm-spin' : undefined} style={{ flexShrink: 0 }} />}
              <span className={u.state === 'downloading' ? 'num ltr' : undefined}>{text}</span>
            </Group>
          )}
        </Button>
      </Tooltip>
      {!onlyNews && u.state === 'dev' && <Text size="xs" c="dimmed">{t('settings.devMode')}</Text>}
      {!onlyNews && u.state === 'error' && (
        // Friendly text; the technical reason is available on hover.
        <Tooltip label={u.message} multiline w={360} withArrow>
          <Text size="xs" c="orange.8" style={{ cursor: 'help' }}>
            {t('settings.updateError')}
          </Text>
        </Tooltip>
      )}
    </Group>
  )
}

/** Footer bar pinned to the bottom of the setup and login screens. */
export function PreAuthFooter(): JSX.Element {
  return (
    <Box
      component="footer"
      className="preauth-footer"
      px="md"
      py={6}
      style={{
        position: 'fixed',
        insetInline: 0,
        bottom: 0,
        borderTop: '1px solid var(--mantine-color-default-border)',
        background: 'var(--mantine-color-body)'
      }}
    >
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <AppCredit />
        <UpdateCheck onlyNews={IS_IOS} />
      </Group>
    </Box>
  )
}
