import { Card, Center, Group, Loader, SimpleGrid, Skeleton, Stack } from '@mantine/core'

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

/** The dashboard's shape in grey while its numbers load: the page is there at once, the numbers fill in. */
export function DashboardSkeleton(): JSX.Element {
  return (
    <Stack gap="sm" className="fill" aria-busy>
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <div>
          <Skeleton height={26} width={260} radius="sm" />
          <Skeleton height={12} width={170} mt={10} radius="sm" />
        </div>
        <Group gap="xs">
          {[130, 120, 130, 120].map((w, i) => <Skeleton key={i} height={34} width={w} radius="sm" />)}
        </Group>
      </Group>
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} withBorder padding="md">
            <Skeleton height={12} width="50%" radius="sm" />
            <Skeleton height={24} width="70%" mt={14} radius="sm" />
            <Skeleton height={10} width="40%" mt={12} radius="sm" />
          </Card>
        ))}
      </SimpleGrid>
      <div className="dash">
        <div className="col">
          <Card withBorder padding="md" className="grow">
            <Skeleton height={16} width={120} radius="sm" />
            <Skeleton mt="md" radius="sm" style={{ flex: 1, minHeight: 200 }} />
          </Card>
        </div>
        <div className="col">
          <Card withBorder padding="md">
            <Skeleton height={16} width={120} radius="sm" />
            <Skeleton height={40} mt="md" radius="sm" />
          </Card>
          <Card withBorder padding="md" className="grow">
            <Skeleton height={16} width={140} radius="sm" />
            <Skeleton height={60} mt="md" radius="sm" />
          </Card>
        </div>
      </div>
    </Stack>
  )
}
