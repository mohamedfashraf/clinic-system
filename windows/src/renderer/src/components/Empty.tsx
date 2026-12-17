import type { ReactNode } from 'react'
import { Stack, Text } from '@mantine/core'

/** Nothing to show: centred in its card, so a tall card doesn't look half empty. */
export function Empty({ icon, text, children }: { icon?: ReactNode; text?: string; children?: ReactNode }): JSX.Element {
  return (
    <Stack className="empty" align="center" justify="center" gap={8} py="md" c="dimmed" style={{ flex: 1 }}>
      {icon}
      {text && <Text size="sm">{text}</Text>}
      {children}
    </Stack>
  )
}
