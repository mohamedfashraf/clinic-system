import { Group, Input, SegmentedControl, Select } from '@mantine/core'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { pad } from '../format'

const HOURS = Array.from({ length: 12 }, (_, i) => String(i || 12))

/** A time with AM / PM on every device: the system's own time box follows the device, which may be set to 24 hours. Value: "14:05". */
export function TimePick({ label, value, onChange }: { label: ReactNode; value: string; onChange: (v: string) => void }): JSX.Element {
  const { t } = useTranslation()
  const [h, m] = value.split(':').map((x) => Number(x) || 0)
  const set = (hour12: number, minute: number, pm: boolean): void => onChange(`${pad((hour12 % 12) + (pm ? 12 : 0))}:${pad(minute)}`)
  const hour = h % 12 || 12
  const pm = h >= 12
  // Every 5 minutes, and the saved minute when it is another one.
  const minutes = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), m])].sort((a, b) => a - b).map(pad)
  return (
    <Input.Wrapper label={label} labelElement="div">
      <Group gap="xs" wrap="nowrap" className="time-pick">
        <Select aria-label={t('common.hour')} data={HOURS} value={String(hour)} allowDeselect={false} onChange={(v) => v && set(Number(v), m, pm)} style={{ flex: 1 }} />
        <span aria-hidden>:</span>
        <Select aria-label={t('common.minute')} data={minutes} value={pad(m)} allowDeselect={false} onChange={(v) => v && set(hour, Number(v), pm)} style={{ flex: 1 }} />
        <SegmentedControl value={pm ? 'pm' : 'am'} onChange={(v) => set(hour, m, v === 'pm')} data={[{ value: 'am', label: t('common.am') }, { value: 'pm', label: t('common.pm') }]} />
      </Group>
    </Input.Wrapper>
  )
}
