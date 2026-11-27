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

/** Check / download / install updates; works before any account exists. */
export function UpdateCheck(): JSX.Element {
  const { t } = useTranslation()
  const [u, setU] = useState<UpdaterStatus>({ state: 'idle' })
  useEffect(() => {
    call<UpdaterStatus>('updater:status').then(setU).catch(() => {})
    return window.api.on('updater:status', (d) => setU(d as UpdaterStatus))
  }, [])

  return (
    <Group gap="xs" wrap="nowrap">
      {u.state === 'available' ? (
        <Button size="xs" leftSection={<Download size={14} />} onClick={() => call('updater:download').catch(showError)}>
          {t('settings.download')} v{u.version}
        </Button>
      ) : u.state === 'downloaded' ? (
        <Button size="xs" color="teal" leftSection={<RotateCcw size={14} />} onClick={() => call('updater:install').catch(showError)}>
          {t('settings.restartInstall')}
        </Button>
      ) : (
        <Button
          size="xs"
          variant="default"
          leftSection={<RefreshCw size={14} />}
          loading={u.state === 'checking'}
          disabled={u.state === 'downloading'}
          onClick={() => call<UpdaterStatus>('updater:check').then(setU).catch(showError)}
        >
          {t('settings.checkUpdates')}
        </Button>
      )}
      {u.state === 'downloading' && <Progress value={u.percent} w={120} size="sm" />}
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
