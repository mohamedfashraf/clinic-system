import { useEffect, useRef } from 'react'
import { Button, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { toast } from '../toast'
import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { UpdaterStatus } from '@shared/types'
import { call, showError } from '../api'
import { IS_IOS } from './AppFooter'
import { useSync } from './SyncBadge'

const ID = 'update-nudge'

/**
 * When another laptop/iPad of the clinic already runs a newer version, this one is told to update (once per version
 * each time the app is opened). Windows: one click downloads it (the menu then offers the restart). iPhone/iPad: opens
 * SideStore with the new version.
 */
export function UpdateNudge(): null {
  const { t } = useTranslation()
  const s = useSync()
  const shown = useRef('')
  const online = s?.on && s.state === 'online'

  useEffect(() => {
    if (!online) return
    const look = (): void => {
      call<{ version: string; name: string } | null>('sync:newer')
        .then((n) => {
          if (!n || shown.current === n.version) return
          shown.current = n.version
          const update = async (): Promise<void> => {
            notifications.hide(ID)
            try {
              const u = await call<UpdaterStatus>('updater:check')
              if (u.state === 'available') await call('updater:download')
              else if (IS_IOS) await call('app:openReleases')
            } catch (e) {
              showError(e)
            }
          }
          toast({
            id: ID,
            kind: 'warn',
            life: false,
            title: t('sync.newerTitle', { version: n.version }),
            text: (
              <Stack gap={8} mt={2}>
                <Text size="sm">{t(IS_IOS ? 'sync.newerIos' : 'sync.newerText', { name: n.name, version: n.version })}</Text>
                <Button size="xs" leftSection={<Download size={14} />} onClick={() => void update()} style={{ alignSelf: 'flex-start' }}>
                  {t('sync.updateNow')}
                </Button>
              </Stack>
            )
          })
        })
        .catch(() => {})
    }
    look()
    const h = setInterval(look, 30 * 60_000)
    return () => clearInterval(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online])
  return null
}
