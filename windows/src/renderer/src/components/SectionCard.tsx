import { Card, Group, Text, type CardProps } from '@mantine/core'
import type { ReactNode } from 'react'

/**
 * A card with a title row: the title (with an optional icon) at the start, an optional action (a link, a button, a
 * switch) at the end, then the content. ONE look for every titled card, so the title's size, weight and the space
 * under it never differ from page to page. A long title wraps; the action keeps its full size.
 */
export function SectionCard({ title, icon, action, children, ...card }: { title: ReactNode; icon?: ReactNode; action?: ReactNode; children?: ReactNode } & Omit<CardProps, 'title'>): React.JSX.Element {
  return (
    <Card withBorder {...card}>
      <Group justify="space-between" mb="sm" wrap="nowrap" align="flex-start" gap="sm">
        <Group gap={8} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
          {icon}
          <Text fw={600} style={{ minWidth: 0 }}>{title}</Text>
        </Group>
        {action && <div style={{ flexShrink: 0 }}>{action}</div>}
      </Group>
      {children}
    </Card>
  )
}
