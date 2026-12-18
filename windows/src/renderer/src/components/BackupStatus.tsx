import { useCallback, useEffect, useState } from 'react'
import { pulse } from '../pulse'
import { Alert, Button, Group, Text } from '@mantine/core'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { BackupStatus as Status } from '@shared/types'
import { call, showError, showOk } from '../api'
import { short } from '../format'
import i18n from '../i18n'
import { useLiveTick } from '../live'
import { useSession } from '../session'

/** Why a backup failed, in plain words. */
export function backupReason(e: string): string {
  return i18n.t(`backups.reason.${e.replace(/[.:]/g, ' ')}`, e)
}

export function useBackupStatus(on: boolean): Status | null {
  const tick = useLiveTick()
  const [s, setS] = useState<Status | null>(null)
  const load = useCallback(() => {
    if (on) call<Status>('backup:status').then(setS).catch(() => {})
  }, [on])
  useEffect(() => {
    load()
    // Also without any change in the data: a backup can become too old while the app stays open.
    const h = setInterval(load, 30 * 60_000)
    return () => clearInterval(h)
  }, [load, tick])
  return s
}

/** Like showError, with the reason of a failed backup in plain words. */
export function showBackupError(e: unknown): void {
  const x = e as { code?: string; params?: { message?: string } }
  if (x?.code === 'backup_failed' && x.params?.message) showError(new Error(i18n.t('backups.failed', { error: backupReason(x.params.message) })))
  else showError(e)
}

/** Is the data safe? One line when it is; what is wrong and the button that fixes it when it isn't. */
export function BackupStatusBox({ s, quiet, noButton }: { s: Status | null; quiet?: boolean; noButton?: boolean }): JSX.Element | null {
  const { t } = useTranslation()
  const { reloadSettings } = useSession()
  const [busy, setBusy] = useState(false)
  if (!s || (quiet && (s.level === 'ok' || (!s.last && !s.error)))) return null

  const run = async (copyDir?: string): Promise<void> => {
    setBusy(true)
    try {
      if (copyDir) {
        await call('settings:save', { backupCopyDir: copyDir })
        await reloadSettings()
      }
      const r = await call<Status>('backup:runNow')
      if (r.copyError) showError(new Error(t('backups.copyFailed', { error: backupReason(r.copyError) })))
      else {
        showOk(t('backups.done'))
        pulse('backup-now')
      }
    } catch (e) {
      showBackupError(e)
    } finally {
      setBusy(false)
    }
  }

  const problems = [
    s.error && t('backups.failed', { error: backupReason(s.error) }),
    !s.error && s.level === 'bad' && t('backups.old'),
    s.copyDir && s.copyLate && t('backups.copyLate', { dir: s.copyDir }),
    !s.offDisk && t('backups.sameDisk'),
    s.missingPhotos > 0 && t('backups.missingPhotos', { n: s.missingPhotos })
  ].filter((x): x is string => !!x)
  const last = s.last ? t('backups.last', { date: short(s.last) }) : t('backups.never')
  const copy = s.copyDir && s.lastCopy ? ` · ${t('backups.lastCopy', { date: short(s.lastCopy) })}` : ''
  return (
    <Alert
      color={s.level === 'ok' ? 'teal' : s.level === 'warn' ? 'orange' : 'red'}
      variant="light"
      p="sm"
      icon={s.level === 'ok' ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}
      styles={{ message: { color: 'var(--mantine-color-text)' } }}
    >
      <Group justify="space-between" gap="sm">
        <div style={{ flex: 1, minWidth: 260 }}>
          {problems.map((p) => <Text key={p} size="sm" fw={600}>{p}</Text>)}
          <Text size={problems.length ? 'xs' : 'sm'} c={problems.length ? 'dimmed' : undefined} className="num">{last}{copy}</Text>
        </div>
        <Group gap="xs">
          {!s.offDisk && s.oneDrive && (
            <Button size="xs" variant="default" loading={busy} onClick={() => void run(s.oneDrive!)}>{t('backups.useOneDrive')}</Button>
          )}
          {!noButton && <Button size="xs" variant="default" data-pulse="backup-now" loading={busy} onClick={() => void run()}>{t('settings.backupNow')}</Button>}
        </Group>
      </Group>
    </Alert>
  )
}
