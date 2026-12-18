import { useSession } from '../session'
import { useEffect, useRef, useState } from 'react'
import { ActionIcon, Indicator, Popover, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { Bell } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { StockNotice } from '@shared/types'
import { call, showError } from '../api'
import { docNo, qty, short } from '../format'
import { useLiveTick } from '../live'

const WARN = ['low_stock', 'out_of_stock']

/** Stock notifications: a pop-up when a box or bottle is opened (or stock runs low), and the list under the bell. */
export function NoticeBell(): JSX.Element {
  const { t } = useTranslation()
  const nav = useNavigate()
  const { can } = useSession()
  const tick = useLiveTick()
  const [rows, setRows] = useState<StockNotice[]>([])
  const [seen, setSeen] = useState('')
  const [opened, setOpened] = useState(false)
  const last = useRef<string | null>(null)

  const text = (n: StockNotice): string =>
    t(`notices.${n.type}`, {
      item: n.container ? t(`inventory.containers.${n.container}`, n.container) : '',
      nth: n.nth,
      of: n.of,
      sealed: n.sealed,
      left: `${qty(n.remaining)} ${t(`inventory.units.${n.unit}`, n.unit)}`
    })

  useEffect(() => {
    call<{ rows: StockNotice[]; seen: string }>('notices:list')
      .then((r) => {
        setRows(r.rows)
        setSeen((s) => (s > r.seen ? s : r.seen))
        const top = r.rows[0]?.key ?? ''
        // The first load only sets the starting point; later ones pop up what is new, one pop-up per product.
        if (last.current !== null) {
          const fresh = r.rows.filter((n) => n.key > last.current!).reverse()
          for (const product of new Set(fresh.map((n) => n.product_id))) {
            const mine = fresh.filter((n) => n.product_id === product)
            notifications.show({
              color: mine.some((n) => WARN.includes(n.type)) ? 'orange' : 'dark',
              title: mine[0].product_name,
              message: <>{mine.map((n) => <div key={n.id}>{text(n)}</div>)}</>,
              autoClose: 8000
            })
          }
        }
        last.current = (last.current ?? '') > top ? last.current : top
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  const toggle = (): void => {
    const top = rows[0]?.key ?? ''
    // Closing marks everything as read, so new ones stay highlighted while the list is open.
    if (opened && top > seen) {
      setSeen(top)
      call('notices:markRead', top).catch(showError)
    }
    setOpened(!opened)
  }
  const unread = rows.filter((n) => n.key > seen).length

  return (
    <Popover opened={opened} onChange={(o) => !o && opened && toggle()} position="bottom-end" width={340} shadow="md" radius="sm">
      <Popover.Target>
        {/* The number sits on the bell's corner (the button around it is round and wider than the bell). */}
        <Indicator label={unread > 9 ? '9+' : unread} disabled={!unread} color="red" size={15} radius="xl" offset={9} className="bell-count">
          <ActionIcon variant="default" aria-label={t('notices.title')} onClick={toggle}>
            <Bell size={18} />
          </ActionIcon>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Text fw={600} size="sm" px="xs" pb={6}>{t('notices.title')}</Text>
        {rows.length === 0 && <Text size="sm" c="dimmed" px="xs" pb="xs">{t('notices.none')}</Text>}
        <ScrollArea.Autosize mah={380}>
          <Stack gap={2}>
            {rows.map((n) => (
              <UnstyledButton
                key={n.id}
                p="xs"
                bg={n.key > seen ? 'var(--mantine-color-gray-light)' : undefined}
                style={{ borderRadius: 'var(--mantine-radius-sm)' }}
                onClick={() => {
                  toggle()
                  if (can('inventory')) nav(`/inventory?product=${n.product_id}`)
                }}
              >
                <Text size="sm" fw={600}>{n.product_name}</Text>
                <Text size="sm" c={WARN.includes(n.type) ? 'orange.8' : undefined}>{text(n)}</Text>
                <Text size="xs" c="dimmed">{[short(n.at), n.user_name, n.invoice_number && docNo(n.invoice_number), n.patient_name].filter(Boolean).join(' · ')}</Text>
              </UnstyledButton>
            ))}
          </Stack>
        </ScrollArea.Autosize>
      </Popover.Dropdown>
    </Popover>
  )
}
