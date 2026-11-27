import { Center, Group, Loader, Skeleton, Stack } from '@mantine/core'

/** Centered spinner for a page or panel that is loading. */
export function PageLoader({ py = 80 }: { py?: number }): JSX.Element {
  return (
    <Center py={py}>
      <Loader size="md" color="dark" type="dots" />
    </Center>
  )
}

/** Grey placeholder rows shown while a list loads for the first time. */
export function ListSkeleton({ rows = 6 }: { rows?: number }): JSX.Element {
  return (
    <Stack gap={10} py="xs">
      {Array.from({ length: rows }, (_, i) => (
        <Group key={i} gap="md" wrap="nowrap">
          <Skeleton height={14} width={60} radius="sm" />
          <Skeleton height={14} style={{ flex: 1 }} radius="sm" />
          <Skeleton height={14} width="18%" radius="sm" />
          <Skeleton height={14} width="14%" radius="sm" />
        </Group>
      ))}
    </Stack>
  )
}
