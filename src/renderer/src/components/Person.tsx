import type { ReactNode } from 'react'
import { Avatar, Group, Text } from '@mantine/core'

/** A person in a table row: initial, name, and a small second line (phone). */
export function Person({ name, sub }: { name: string | null | undefined; sub?: ReactNode }): JSX.Element {
  const n = (name ?? '').trim()
  return (
    <Group gap={10} wrap="nowrap">
      <Avatar size={30} color="gray" variant="light" aria-hidden>
        {[...n][0]?.toUpperCase()}
      </Avatar>
      <div style={{ minWidth: 0 }}>
        <Text size="sm" fw={600} lh={1.35} truncate>{n}</Text>
        {sub && <Text size="xs" c="dimmed" lh={1.3} component="div">{sub}</Text>}
      </div>
    </Group>
  )
}
