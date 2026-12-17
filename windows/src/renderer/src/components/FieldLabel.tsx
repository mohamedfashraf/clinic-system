import { Group, Popover, Text, Tooltip } from '@mantine/core'
import { IS_IOS } from './AppFooter'
import { Info as IconInfoCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { helpAr, helpEn } from '../i18n/help'

/** Help bubbles open downwards rather than over the clock and battery. */
let room = { width: 0, top: 4 }
const clock = (): number => {
  // Measured once per screen size: every label on a form asks.
  if (room.width !== innerWidth) room = { width: innerWidth, top: (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0) + 4 }
  return room.top
}

/** Field label with an ⓘ icon; hovering it explains what the field is for. */
export function L({ k, v }: { k: string; v?: Record<string, string> }): JSX.Element {
  const { t, i18n } = useTranslation()
  const help = (i18n.language === 'ar' ? helpAr : helpEn)[k.replace(/\./g, '_')]
  if (!help) return <>{t(k, v)}</>
  return (
    <Group gap={4} wrap="nowrap" component="span" style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
      {t(k, v)}
      {IS_IOS ? (
        // Touch screens: tap the ⓘ to open the explanation, tap anywhere else to close it.
        <Popover width={260} withArrow shadow="md" position="top" middlewares={{ flip: { padding: { top: clock() } }, shift: true }}>
          <Popover.Target>
            <span role="button" aria-label="?" className="help-tap" onClick={(e) => { e.preventDefault(); e.stopPropagation() }}>
              <IconInfoCircle size={15} style={{ opacity: 0.6 }} />
            </span>
          </Popover.Target>
          <Popover.Dropdown>
            <Text size="sm">{help}</Text>
          </Popover.Dropdown>
        </Popover>
      ) : <Tooltip label={help} multiline w={280} withArrow openDelay={150} events={{ hover: true, focus: false, touch: true }}>
        <IconInfoCircle size={14} style={{ opacity: 0.55, cursor: 'help', flexShrink: 0 }} tabIndex={-1} />
      </Tooltip>}
    </Group>
  )
}
