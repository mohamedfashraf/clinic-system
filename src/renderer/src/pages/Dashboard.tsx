import { ListSkeleton, PageLoader } from '../components/Loading'
import { useLiveTick } from '../live'
import { OkText } from '../components/OkText'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, Group, SimpleGrid, Stack, Table, Text, ThemeIcon, Title, Alert } from '@mantine/core'
import { TriangleAlert as IconAlertTriangle, MessageCircle as IconBrandWhatsapp, Calendar as IconCalendar, Banknote as IconCash, Clock as IconClock, Package as IconPackage, Plus as IconPlus, Receipt as IconReceipt, Users as IconUsers } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import type { DashboardData } from '@shared/types'
import { call, showError } from '../api'
import { daysUntil, money, qty } from '../format'
import { useSession } from '../session'

function Stat({ label, value, icon, color, sub }: { label: string; value: ReactNode; icon: ReactNode; color: string; sub?: string }): JSX.Element {
  return (
    <Card withBorder padding="md">
      <Group justify="space-between" wrap="nowrap">
        <div>
          <Text size="sm" c="dimmed">
            {label}
          </Text>
          <Text fw={700} size="lg" className="num">
            {value}
          </Text>
          {sub && (
            <Text size="xs" c="dimmed">
              {sub}
            </Text>
          )}
        </div>
        <ThemeIcon size={36} radius="sm" variant="light" color={color}>
          {icon}
        </ThemeIcon>
      </Group>
    </Card>
  )
}

function Panel({ title, icon, children, color = 'dark' }: { title: string; icon: ReactNode; children: ReactNode; color?: string }): JSX.Element {
  return (
    <Card withBorder padding="md">
      <Group gap="xs" mb="sm">
        <ThemeIcon variant="light" color={color} size="md">
          {icon}
        </ThemeIcon>
        <Text fw={600}>{title}</Text>
      </Group>
      {children}
    </Card>
  )
}

export default function Dashboard(): JSX.Element {
  const { t } = useTranslation()
  const nav = useNavigate()
  const { isAdmin, settings } = useSession()
  const [d, setD] = useState<DashboardData | null>(null)
  const tick = useLiveTick()

  useEffect(() => {
    call<DashboardData>('reports:dashboard').then(setD).catch(showError)
  }, [tick])

  if (!d) return <PageLoader />
  const good = <OkText>{t('dashboard.allGood')}</OkText>

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('nav.dashboard')}</Title>
        <Button leftSection={<IconPlus size={18} />} onClick={() => nav('/new')}>
          {t('nav.newSale')}
        </Button>
      </Group>

      <SimpleGrid cols={{ base: 2, md: isAdmin ? 4 : 2 }} spacing="sm">
        {isAdmin && <Stat label={t('dashboard.todayRevenue')} value={money(d.todayRevenue)} icon={<IconCash />} color="teal" sub={`${t('dashboard.todayInvoices')}: ${d.todayInvoices}`} />}
        {isAdmin && <Stat label={t('dashboard.monthRevenue')} value={money(d.monthRevenue)} icon={<IconReceipt />} color="dark" />}
        {isAdmin && (
          <div className="clickable-row" onClick={() => nav('/patients?owing=1')}>
            <Stat label={t('dashboard.outstanding')} value={money(d.outstanding)} icon={<IconClock />} color="orange" sub={t('dashboard.seeWhoOwes')} />
          </div>
        )}
        {!isAdmin && <Stat label={t('dashboard.todayInvoices')} value={d.todayInvoices} icon={<IconReceipt />} color="dark" />}
        <Stat label={t('dashboard.patients')} value={d.patientsCount} icon={<IconUsers />} color="grape" sub={t('dashboard.newThisMonth', { count: d.newPatientsMonth })} />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
        <Panel title={t('dashboard.todayAppointments')} icon={<IconCalendar size={18} />}>
          {d.todayAppointments.length === 0 ? (
            <Text size="sm" c="dimmed">{t('dashboard.noAppointments')}</Text>
          ) : (
            <Table highlightOnHover>
              <Table.Tbody>
                {d.todayAppointments.map((a) => (
                  <Table.Tr key={a.id} className="clickable-row" onClick={() => nav(`/patients/${a.patient_id}`)}>
                    <Table.Td className="num" w={70}>{a.start_at.slice(11, 16)}</Table.Td>
                    <Table.Td>{a.patient_name}</Table.Td>
                    <Table.Td>{a.type}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={a.status === 'done' ? 'teal' : a.status === 'scheduled' ? 'blue' : 'gray'}>
                        {t(`appointments.status.${a.status}`)}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Panel>

        <Panel title={t('dashboard.followups')} icon={<IconBrandWhatsapp size={18} />} color="green">
          {d.followups.length === 0 ? (
            good
          ) : (
            <Table>
              <Table.Tbody>
                {d.followups.map((f) => (
                  <Table.Tr key={f.invoice_id}>
                    <Table.Td className="num" w={100}>{f.next_followup}</Table.Td>
                    <Table.Td className="clickable-row" onClick={() => nav(`/patients/${f.patient_id}`)}>{f.patient_name}</Table.Td>
                    <Table.Td w={40}>
                      {f.phone && (
                        <Button
                          size="compact-xs"
                          variant="light"
                          color="green"
                          onClick={() =>
                            call('app:whatsapp', {
                              phone: f.phone,
                              text: t('appointments.reminderText', {
                                name: f.patient_name,
                                clinic: settings?.clinicNameAr || settings?.clinicName,
                                date: f.next_followup,
                                time: ''
                              })
                            }).catch(showError)
                          }
                        >
                          <IconBrandWhatsapp size={14} />
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Panel>

        <Panel title={t('dashboard.lowStock')} icon={<IconPackage size={18} />} color="orange">
          {d.lowStock.length === 0 ? (
            good
          ) : (
            <Table>
              <Table.Tbody>
                {d.lowStock.map((p) => (
                  <Table.Tr key={p.id} className="clickable-row" onClick={() => nav(`/inventory?product=${p.id}`)}>
                    <Table.Td>{p.name}</Table.Td>
                    <Table.Td className="num">
                      <Badge color="orange" variant="light">
                        {qty(p.stock)} {p.unit} {t('dashboard.left')}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Panel>

        <Panel title={t('dashboard.expiring')} icon={<IconAlertTriangle size={18} />} color="red">
          {d.expiring.length === 0 && d.openedExpiring.length === 0 ? (
            good
          ) : (
            <Table>
              <Table.Tbody>
                {d.openedExpiring.map((b) => (
                  <Table.Tr key={`o${b.id}`} className="clickable-row" onClick={() => nav(`/inventory?product=${b.product_id}`)}>
                    <Table.Td>
                      {b.product_name} <Text span size="xs" c="dimmed">({t('inventory.opened')})</Text>
                    </Table.Td>
                    <Table.Td className="num">{qty(b.qty_remaining)} {b.unit}</Table.Td>
                    <Table.Td>
                      <Badge color={daysUntil(b.open_expiry) < 0 ? 'red' : 'orange'}>
                        {t('dashboard.useBefore')} {b.open_expiry}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
                {d.expiring.map((b) => (
                  <Table.Tr key={b.id} className="clickable-row" onClick={() => nav(`/inventory?product=${b.product_id}`)}>
                    <Table.Td>
                      {b.product_name} {b.lot_number && <Text span size="xs" c="dimmed">· {b.lot_number}</Text>}
                    </Table.Td>
                    <Table.Td className="num">{qty(b.qty_remaining)} {b.unit}</Table.Td>
                    <Table.Td>
                      <Badge color={daysUntil(b.expiry_date!) < 0 ? 'red' : daysUntil(b.expiry_date!) < 30 ? 'orange' : 'yellow'}>
                        {daysUntil(b.expiry_date!) < 0 ? t('inventory.expired') : b.expiry_date}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Panel>
      </SimpleGrid>

      {isAdmin && d.monthly.length > 0 && (
        <Panel title={t('dashboard.monthly')} icon={<IconCash size={18} />} color="teal">
          <div style={{ width: '100%', height: 260, direction: 'ltr' }}>
            <ResponsiveContainer>
              <BarChart data={d.monthly}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="month" fontSize={12} />
                <YAxis fontSize={12} width={70} />
                <Tooltip formatter={(v: number) => money(v)} cursor={{ fill: 'var(--mantine-color-gray-light)' }} />
                <Bar isAnimationActive={false} name={t('reports.revenue')} dataKey="revenue" fill="var(--mantine-primary-color-filled)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}
    </Stack>
  )
}
