import { Card, Group, Stack, Text, UnstyledButton } from '@mantine/core'
import type { ReactNode } from 'react'

/**
 * A number card: the label, then the number (and an optional badge beside it, or a line under it).
 * One piece for every number on every screen, so they all read the same. `small` is for side panels.
 */
export function StatCard({ label, value, badge, extra, onClick, small }: {
  label: string
  value: ReactNode
  badge?: ReactNode
  extra?: ReactNode
  onClick?: () => void
  small?: boolean
}): JSX.Element {
  const body = (
    <Card withBorder padding={small ? 'sm' : 'md'} h="100%" className="stat">
      <Stack gap={small ? 2 : 4} miw={0}>
        <Text size={small ? 'xs' : 'sm'} c="dimmed">{label}</Text>
        <Group gap={6} wrap="nowrap">
          <Text fw={600} size="xl" lh={1.2} className="num" component="div">{value}</Text>
          {badge}
        </Group>
        {extra}
      </Stack>
    </Card>
  )
  return onClick ? (
    <UnstyledButton onClick={onClick} h="100%" style={{ display: 'block' }}>{body}</UnstyledButton>
  ) : body
}
