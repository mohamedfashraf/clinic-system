import { Group, Tooltip } from '@mantine/core'
import { Info as IconInfoCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { helpAr, helpEn } from '../i18n/help'

/** Field label with an ⓘ icon; hovering it explains what the field is for. */
export function L({ k }: { k: string }): JSX.Element {
  const { t, i18n } = useTranslation()
  const help = (i18n.language === 'ar' ? helpAr : helpEn)[k.replace(/\./g, '_')]
  if (!help) return <>{t(k)}</>
  return (
    <Group gap={4} wrap="nowrap" component="span" style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
      {t(k)}
      <Tooltip label={help} multiline w={280} withArrow openDelay={150} events={{ hover: true, focus: false, touch: true }}>
        <IconInfoCircle size={14} style={{ opacity: 0.55, cursor: 'help', flexShrink: 0 }} tabIndex={-1} />
      </Tooltip>
    </Group>
  )
}
