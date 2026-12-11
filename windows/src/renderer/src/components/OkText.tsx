import { Group, Text, type TextProps } from '@mantine/core'
import { CircleCheck } from 'lucide-react'
import type { ReactNode } from 'react'

/** Green "all good" text with a circled check icon (used instead of a plain ✓). */
export function OkText({ children, size = 'sm' }: { children: ReactNode; size?: TextProps['size'] }): JSX.Element {
  return (
    <Group gap={5} wrap="nowrap" c="teal.7">
      <CircleCheck size={size === 'xs' ? 13 : 15} strokeWidth={2} />
      <Text size={size} c="teal.7">
        {children}
      </Text>
    </Group>
  )
}
