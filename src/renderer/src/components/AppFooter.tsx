import { useEffect, useState } from 'react'
import { Anchor, Box, Button, Group, Progress, Text, Tooltip } from '@mantine/core'
import { Github, RefreshCw, Download, RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { UpdaterStatus } from '@shared/types'
import { call, showError } from '../api'
import { useSession } from '../session'
import { OkText } from './OkText'

export const AUTHOR = 'mohamedfashraf'

/** "v0.1.0 · Built 2026-11-27 · mohamedfashraf" (links to the GitHub profile). */
export function AppCredit({ compact }: { compact?: boolean }): JSX.Element {
  const { t } = useTranslation()
  const { status } = useSession()
  return (
    <Group gap={6} justify="center" wrap="wrap">
      <Text size="xs" c="dimmed">
        v{status?.version}
        {!compact && ` · ${t('app.built')} ${__BUILD_DATE__}`}
      </Text>
      <Anchor size="xs" c="dimmed" onClick={() => call('app:openAuthor').catch(showError)} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
        <Github size={12} />
        {!compact && AUTHOR}
      </Anchor>
    </Group>
  )
}

const mb = (bytes: number): string => (bytes / 1048576).toFixed(1)

/**
 * Check for updates. When an update is found it downloads by itself: the button turns into a
 * progress bar (MB downloaded / total MB and speed), then into "Restart to update".
 * Works before any account exists.
 */
export function UpdateCheck(): JSX.Element {
  const { t } = useTranslation()
  const [u, setU] = useState<UpdaterStatus>({ state: 'idle' })
  const [version, setVersion] = useState('')

  useEffect(() => {
    call<UpdaterStatus>('updater:status').then(setU).catch(() => {})
    return window.api.on('updater:status', (d) => setU(d as UpdaterStatus))
  }, [])

  // Found an update: remember its version and start downloading right away.
  useEffect(() => {
    if (u.state === 'available') {
      setVersion(u.version)
      call('updater:download').catch(showError)
    }
    if (u.state === 'downloaded') setVersion(u.version)
  }, [u])

  if (u.state === 'downloading') {
    const pct = Math.max(0, Math.min(100, u.percent))
    return (
      <Box
        px="sm"
        py={5}
        w={300}
        style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 999, background: 'var(--mantine-color-body)' }}
      >
        <Group gap={8} wrap="nowrap">
          <Download size={15} className="cm-bounce" style={{ flexShrink: 0 }} />
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Group justify="space-between" gap={4} wrap="nowrap">
              <Text size="xs" fw={600} truncate>
                {t('settings.downloadingVersion', { version: version || '' })}
              </Text>
              <Text size="xs" fw={700} className="num">
                {Math.floor(pct)}%
              </Text>
            </Group>
            <Progress value={pct} size={5} radius="xl" animated striped mt={3} transitionDuration={300} />
            <Text size="10px" c="dimmed" className="num ltr" mt={2} ta="center">
              {mb(u.transferred)} / {mb(u.total || 0)} MB{u.bytesPerSecond > 0 ? ` · ${mb(u.bytesPerSecond)} MB/s` : ''}
            </Text>
          </Box>
        </Group>
      </Box>
    )
  }

  if (u.state === 'downloaded') {
    return (
      <Button
        size="xs"
        radius="xl"
        color="teal"
        className="cm-pulse"
        leftSection={<RotateCcw size={14} />}
        onClick={() => call('updater:install').catch(showError)}
      >
        {t('settings.restartToUpdate', { version })}
      </Button>
    )
  }

  return (
    <Group gap="xs" wrap="nowrap">
      <Button
        size="xs"
        variant="default"
        radius="xl"
        leftSection={<RefreshCw size={14} />}
        loading={u.state === 'checking' || u.state === 'available'}
        onClick={() => call<UpdaterStatus>('updater:check').then(setU).catch(showError)}
      >
        {t('settings.checkUpdates')}
      </Button>
      {u.state === 'not-available' && <OkText size="xs">{t('settings.upToDate')}</OkText>}
      {u.state === 'dev' && <Text size="xs" c="dimmed">{t('settings.devMode')}</Text>}
      {u.state === 'error' && (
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
        <UpdateCheck />
      </Group>
    </Box>
  )
}
