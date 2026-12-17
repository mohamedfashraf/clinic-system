import type { CSSProperties } from 'react'
import { Card, Group, SimpleGrid, Skeleton, Stack } from '@mantine/core'

/*
 * While a page loads it shows its own shape in grey: never a spinner, never an empty page that says "nothing here".
 * scripts/smoke.mjs opens every page with its data held back to check this.
 */

/** Grey placeholder rows shown while a list loads for the first time. */
export function ListSkeleton({ rows = 6 }: { rows?: number }): JSX.Element {
  return (
    <Stack gap={10} py="xs" aria-busy>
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

/** The Insights page's shape in grey (its title and dates are already there): numbers, chart, profit, then the lists. */
export function ReportsSkeleton(): JSX.Element {
  return (
    <Stack gap="sm" className="fill" aria-busy>
      <div className="stats">
        {[0, 1, 2, 3, 4].map((i) => (
          <Card key={i} withBorder>
            <Skeleton height={12} width="55%" my={4} radius="sm" />
            <Skeleton height={18} width="75%" my={5} radius="sm" />
          </Card>
        ))}
      </div>
      <Card withBorder>
        <Skeleton height={16} width={140} radius="sm" />
        <Skeleton height={190} mt="md" radius="sm" />
      </Card>
      <Card withBorder>
        <Skeleton height={16} width={120} radius="sm" />
        <Skeleton height={40} mt="md" radius="sm" />
      </Card>
      <div className="insights fill">
        {['half', 'half', undefined, undefined, undefined].map((c, i) => (
          <Card key={i} withBorder className={c}>
            <Skeleton height={16} width={120} radius="sm" />
            <Skeleton height={12} mt="md" radius="sm" />
            <Skeleton height={12} mt="sm" width="70%" radius="sm" />
          </Card>
        ))}
      </div>
    </Stack>
  )
}

/** A patient's page: name and buttons, the tabs, then the list. */
export function PatientSkeleton(): JSX.Element {
  return (
    <Stack className="fill" aria-busy>
      <Card withBorder>
        <Group justify="space-between" align="flex-start">
          <div>
            <Skeleton height={26} width={220} radius="sm" />
            <Skeleton height={12} width={160} mt={12} radius="sm" />
          </div>
          <Group>
            {[70, 70, 110, 90, 120].map((w, i) => <Skeleton key={i} height={34} width={w} radius="sm" />)}
          </Group>
        </Group>
      </Card>
      <Group gap="lg" px="xs">
        {[80, 100, 60, 80, 50].map((w, i) => <Skeleton key={i} height={14} width={w} my={10} radius="sm" />)}
      </Group>
      <Card withBorder className="fill">
        <ListSkeleton />
      </Card>
    </Stack>
  )
}

/** An invoice in the side panel: patient, items, payments. */
export function InvoiceSkeleton(): JSX.Element {
  return (
    <Stack aria-busy>
      <Group justify="space-between">
        <div>
          <Skeleton height={20} width={180} radius="sm" />
          <Skeleton height={12} width={220} mt={10} radius="sm" />
        </div>
        <Skeleton height={26} width={110} radius="sm" />
      </Group>
      <Card withBorder><ListSkeleton rows={3} /></Card>
      <Card withBorder><ListSkeleton rows={2} /></Card>
      <Skeleton height={34} width={160} radius="sm" />
    </Stack>
  )
}

/** A receipt: lines on the sheet, which is white paper in dark mode too. */
export function ReceiptSkeleton(): JSX.Element {
  return (
    <div aria-busy style={{ padding: 32, '--mantine-color-body': '#fff', '--mantine-color-dark-4': '#e9ecef' } as CSSProperties}>
      <Skeleton height={22} width="45%" radius="sm" />
      <Skeleton height={10} width="30%" mt={12} mb={32} radius="sm" />
      {['100%', '85%', '92%', '60%'].map((w) => <Skeleton key={w} height={12} width={w} mt={14} radius="sm" />)}
      <Skeleton height={20} width="35%" mt={32} radius="sm" />
    </div>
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
