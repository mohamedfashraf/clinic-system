import { CurrencyPicker } from '../components/CurrencyPicker'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Title,
  Tooltip as MTooltip,
  UnstyledButton
} from '@mantine/core'
import {
  Calendar,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Package,
  PackagePlus,
  Plus,
  Receipt,
  TriangleAlert,
  TrendingDown,
  TrendingUp,
  UserPlus
} from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import { BackupStatusBox, useBackupStatus } from '../components/BackupStatus'
import { Amount } from '../components/Amount'
import type { Appointment, DashboardData } from '@shared/types'
import { call, showError } from '../api'
import { axisMoney, daysUntil, docNo, money, qty, short, timeOf } from '../format'
import { useLiveTick } from '../live'
import { useSession } from '../session'
import { Empty } from '../components/Empty'
import { OkText } from '../components/OkText'
import { DashboardSkeleton } from '../components/Loading'
import PatientForm from '../components/PatientForm'
import InvoiceDrawer from '../components/InvoiceDrawer'
import { SectionCard } from '../components/SectionCard'
import { StatCard } from '../components/StatCard'

/** One stat card. The number is the card; `extra` holds the comparison badge or a hint. */
const Stat = StatCard

function Section({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }): JSX.Element {
  return <SectionCard title={title} action={action} padding="md" className={className}>{children}</SectionCard>
}

interface Attention {
  key: string
  icon: ReactNode
  text: ReactNode
  badge: ReactNode
  onClick: () => void
}

export default function Dashboard(): JSX.Element {
  const { t, i18n } = useTranslation()
  const nav = useNavigate()
  const { isAdmin, settings, can, canStock } = useSession()
  const tick = useLiveTick()
  const [d, setD] = useState<DashboardData | null>(null)
  // Currency of the chart (empty = the main one). The totals always show every currency.
  const [cur, setCur] = useState('')
  const [chart, setChart] = useState<'month' | 'year'>('month')
  const [newPatient, setNewPatient] = useState(false)
  const [invoiceId, setInvoiceId] = useState<number | null>(null)
  const [again, setAgain] = useState(0)

  useEffect(() => {
    call<DashboardData>('reports:dashboard', { currency: cur }).then(setD).catch(showError)
  }, [tick, cur, again])

  const backup = useBackupStatus(isAdmin)

  if (!d) return <DashboardSkeleton />

  const rtl = i18n.language === 'ar'
  const Chevron = rtl ? ChevronLeft : ChevronRight
  const dateLabel = new Date().toLocaleDateString(rtl ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  // This month vs the same days of last month
  const shownMonth = d.monthRevenue.find((a) => a.currency === d.shownCurrency)?.amount ?? 0
  const delta = d.lastMonthSamePeriod > 0 ? Math.round(((shownMonth - d.lastMonthSamePeriod) / d.lastMonthSamePeriod) * 100) : null
  const deltaBadge =
    delta === null ? (
      <Text size="xs" c="dimmed">
        {t('dashboard.noCompare')}
      </Text>
    ) : (
      <Group gap={4}>
        <Badge size="sm" variant="light" color={delta >= 0 ? 'teal' : 'red'} leftSection={delta >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}>
          {delta >= 0 ? '+' : ''}
          {delta}%
        </Badge>
        <Text size="xs" c="dimmed">
          {t('dashboard.vsLastMonth')}
        </Text>
      </Group>
    )

  // One "needs attention" list: low stock, expiring boxes, opened boxes, follow-ups
  const at = (b: { branch_name: string | null }): string => (b.branch_name === null ? '' : ` · ${b.branch_name || t('branches.main')}`)
  const attention: Attention[] = [
    ...d.attention.minus.map((x) => ({
      key: `minus${x.product_id}`,
      icon: <TriangleAlert size={16} color="var(--mantine-color-red-filled)" />,
      text: x.product,
      badge: <Badge size="sm" variant="light" color="red">{t('sync.minus', { qty: `${qty(x.qty)} ${t(`inventory.units.${x.unit}`, x.unit)}` })}</Badge>,
      onClick: () => nav(`/inventory?product=${x.product_id}`)
    })),
    ...d.attention.overpaid.map((x) => ({
      key: `over${x.invoice_id}`,
      icon: <TriangleAlert size={16} color="var(--mantine-color-red-filled)" />,
      text: `${x.patient} · ${docNo(x.number)}`,
      badge: <Badge size="sm" variant="light" color="red">{t('sync.overpaid', { amount: money(x.over, x.currency) })}</Badge>,
      onClick: () => setInvoiceId(x.invoice_id)
    })),
    ...d.lowStock.map((p) => ({
      key: `low${p.id}`,
      icon: <Package size={16} color="var(--mantine-color-dimmed)" />,
      text: p.name,
      badge: (
        <Badge size="sm" variant="light" color="orange">
          {qty(p.stock)} {t(`inventory.units.${p.unit}`, p.unit)} {t('dashboard.left')}
        </Badge>
      ),
      onClick: () => nav(`/inventory?product=${p.id}`)
    })),
    ...d.openedExpiring.map((b) => ({
      key: `open${b.id}`,
      icon: <TriangleAlert size={16} color="var(--mantine-color-dimmed)" />,
      text: `${b.product_name} (${t('inventory.opened')})${at(b)}`,
      badge: (
        <Badge size="sm" variant="light" color={daysUntil(b.open_expiry) < 0 ? 'red' : 'orange'}>
          <span className="word">{t('dashboard.useBefore')} </span>{b.open_expiry}
        </Badge>
      ),
      onClick: () => nav(`/inventory?product=${b.product_id}`)
    })),
    ...d.expiring.map((b) => ({
      key: `exp${b.id}`,
      icon: <TriangleAlert size={16} color="var(--mantine-color-dimmed)" />,
      text: `${b.product_name}${b.lot_number ? ` · ${b.lot_number}` : ''}${at(b)}`,
      badge: (
        <Badge size="sm" variant="light" color={daysUntil(b.expiry_date!) < 0 ? 'red' : 'orange'}>
          {daysUntil(b.expiry_date!) < 0 ? t('inventory.expired') : <><span className="word">{t('inventory.expiry')} </span>{b.expiry_date}</>}
        </Badge>
      ),
      onClick: () => nav(`/inventory?product=${b.product_id}`)
    })),
    ...d.followups.map((f) => ({
      key: `fu${f.invoice_id}`,
      icon: <MessageCircle size={16} color="var(--mantine-color-dimmed)" />,
      text: f.patient_name,
      badge: (
        <Group gap={6} wrap="nowrap">
          <Badge size="sm" variant="light" color="gray">
            <span className="word">{t('invoice.nextFollowup')} </span>{f.next_followup}
          </Badge>
          {f.phone && (
            <MTooltip label={t('appointments.reminder')}>
              <ActionIcon
                size="sm"
                variant="default"
                onClick={(e) => {
                  e.stopPropagation()
                  call('app:whatsapp', {
                    phone: f.phone,
                    text: t('appointments.reminderText', {
                      name: f.patient_name,
                      clinic: (rtl && settings?.clinicNameAr) || settings?.clinicName,
                      date: f.next_followup,
                      time: ''
                    })
                  }).catch(showError)
                }}
              >
                <MessageCircle size={13} />
              </ActionIcon>
            </MTooltip>
          )}
        </Group>
      ),
      onClick: () => nav(`/patients/${f.patient_id}`)
    }))
  ]

  const chartData =
    chart === 'month'
      ? d.daily.map((x) => ({ label: x.day.slice(8), revenue: x.revenue }))
      : d.monthly.map((x) => ({ label: x.month.slice(2), revenue: x.revenue }))

  // Today's appointments: the next visit still to come (or going on now) is shown big, with its buttons.
  const now = Date.now()
  const at0 = (a: Appointment): number => new Date(a.start_at.replace(' ', 'T')).getTime()
  const next = d.todayAppointments.find((a) => a.status === 'scheduled' && at0(a) + (a.duration_min || 30) * 60000 > now)
  const untilText = (a: Appointment): string => {
    const min = Math.round((at0(a) - now) / 60000)
    if (min <= 0) return t('dashboard.nowOn')
    return min < 60 ? t('dashboard.inMin', { n: min }) : t('dashboard.inHours', { h: Math.floor(min / 60), m: min % 60 })
  }
  const setStatus = (a: Appointment, status: Appointment['status']): void => {
    call('appointments:save', { ...a, status }).then(() => setAgain((x) => x + 1)).catch(showError)
  }
  const remindAppt = (a: Appointment): void => {
    call('app:whatsapp', {
      phone: a.patient_phone,
      text: t('appointments.reminderText', {
        name: a.patient_name,
        clinic: (rtl && settings?.clinicNameAr) || settings?.clinicName,
        date: a.start_at.slice(0, 10),
        time: timeOf(a.start_at)
      })
    }).catch(showError)
  }

  const appointments = can('appointments') && (
            <Section
              className="grow whole"
              title={t('dashboard.todayAppointments')}
              action={
                <Button size="compact-sm" variant="subtle" rightSection={<Chevron size={14} />} onClick={() => nav('/appointments')}>
                  {t('dashboard.viewAll')}
                </Button>
              }
            >
              {d.todayAppointments.length === 0 ? (
                <Empty icon={<Calendar size={30} strokeWidth={1.4} />} text={t('dashboard.noAppointments')}>
                  <Button size="compact-sm" variant="light" leftSection={<CalendarPlus size={14} />} onClick={() => nav('/appointments?new=1')}>
                    {t('appointments.add')}
                  </Button>
                </Empty>
              ) : (
                <>
                  {next && (
                    <div className="next-up">
                      <Text size="xs" c="dimmed" className="num">
                        {t('dashboard.nextUp')} · {untilText(next)} · {timeOf(next.start_at)}
                      </Text>
                      <Text fw={600} size="lg" truncate>
                        {next.patient_name}
                      </Text>
                      {next.type && (
                        <Text size="sm" c="dimmed" truncate>
                          {next.type}
                        </Text>
                      )}
                      <Group gap={8} mt={10} wrap="nowrap">
                        <Button size="compact-sm" onClick={() => setStatus(next, 'arrived')}>
                          {t('appointments.status.arrived')}
                        </Button>
                        {can('patients') && (
                          <Button size="compact-sm" variant="default" onClick={() => nav(`/patients/${next.patient_id}`)}>
                            {t('dashboard.openFile')}
                          </Button>
                        )}
                        {next.patient_phone && (
                          <MTooltip label={t('appointments.reminder')}>
                            <ActionIcon variant="default" size={26} aria-label={t('appointments.reminder')} onClick={() => remindAppt(next)}>
                              <MessageCircle size={14} />
                            </ActionIcon>
                          </MTooltip>
                        )}
                      </Group>
                    </div>
                  )}
                  <div className="rows appt-rows">
                    {d.todayAppointments
                      .filter((a) => a.id !== next?.id)
                      .map((a) => (
                        <UnstyledButton
                          key={a.id}
                          onClick={() => can('patients') && nav(`/patients/${a.patient_id}`)}
                          data-past={['done', 'cancelled', 'no_show'].includes(a.status) || undefined}
                        >
                          <Group wrap="nowrap" gap="md">
                            <Text fw={600} className="num" w={76}>
                              {timeOf(a.start_at)}
                            </Text>
                            <Text fw={500} truncate style={{ flex: 1, minWidth: 0 }}>
                              {a.patient_name}
                            </Text>
                            {a.status === 'arrived' ? (
                              <Button
                                size="compact-xs"
                                variant="default"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setStatus(a, 'done')
                                }}
                              >
                                {t('appointments.status.arrived')} · {t('appointments.status.done')}
                              </Button>
                            ) : (
                              <Text size="xs" c="dimmed" truncate maw="40%">
                                {a.status === 'scheduled' ? a.type : t(`appointments.status.${a.status}`)}
                              </Text>
                            )}
                          </Group>
                        </UnstyledButton>
                      ))}
                  </div>
                  <Text size="xs" c="dimmed" className="num appt-count">
                    {t('dashboard.dayCount', {
                      total: d.todayAppointments.length,
                      done: d.todayAppointments.filter((a) => a.status === 'done').length,
                      left: d.todayAppointments.filter((a) => a.status === 'scheduled' || a.status === 'arrived').length
                    })}
                  </Text>
                </>
              )}
            </Section>
  )

  return (
    <Stack gap="sm" className="fill fits dash-page">
      {/* Today + quick actions */}
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <div>
          <Title order={2} className="page-title">
            {dateLabel}
          </Title>
          {backup?.level === 'ok' && backup.last && (
            <Text c="dimmed" size="sm" className="num">
              {t('backups.last', { date: short(backup.last) })}
            </Text>
          )}
        </div>
        <Group gap="xs">
          {can('sale') && <Button leftSection={<Plus size={16} />} onClick={() => nav('/new')}>
            {t('nav.newSale')}
          </Button>}
          {can('patients') && <Button variant="default" leftSection={<UserPlus size={16} />} onClick={() => setNewPatient(true)}>
            {t('patients.add')}
          </Button>}
          {can('appointments') && <Button variant="default" leftSection={<CalendarPlus size={16} />} onClick={() => nav('/appointments?new=1')}>
            {t('appointments.add')}
          </Button>}
          {canStock('add') && (
            <Button variant="default" leftSection={<PackagePlus size={16} />} onClick={() => nav('/inventory')}>
              {t('inventory.receive')}
            </Button>
          )}
        </Group>
      </Group>

      {isAdmin && <BackupStatusBox s={backup} quiet />}

      {/* Stats: one style for all. One row of four whenever the page is 640px wide or more (owner: on a small window two
          rows took half the height); the width of the page, not the window, decides. */}
      <div className="dash-stats">
      <SimpleGrid type="container" cols={{ base: 2, '640px': isAdmin ? 4 : 2 }} spacing={{ base: 'sm' }}>
        {isAdmin && (
          <Stat
            label={t('dashboard.todayRevenue')}
            value={<Amount a={d.todayRevenue} stacked />}
            extra={
              <Text size="xs" c="dimmed">
                {t('dashboard.todayInvoices')}: {d.todayInvoices}
              </Text>
            }
          />
        )}
        {isAdmin && <Stat label={t('dashboard.monthRevenue')} value={<Amount a={d.monthRevenue} stacked />} extra={deltaBadge} />}
        {isAdmin && (
          <Stat
            label={t('dashboard.outstanding')}
            value={<Amount a={d.outstanding} stacked />}
            onClick={() => nav('/patients?owing=1')}
            extra={
              <Text size="xs" c="dimmed">
                {t('dashboard.seeWhoOwes')}
              </Text>
            }
          />
        )}
        {!isAdmin && can('invoices') && <Stat label={t('dashboard.todayInvoices')} value={d.todayInvoices} />}
        {can('patients') && <Stat
          label={t('dashboard.patients')}
          value={d.patientsCount}
          onClick={() => nav('/patients')}
          extra={
            <Text size="xs" c="dimmed">
              {t('dashboard.newThisMonth', { count: d.newPatientsMonth })}
            </Text>
          }
        />}
      </SimpleGrid>
      </div>

      {/* Two columns of equal height: the chart (staff: the sales) and today's appointments take the free space. */}
      <div className="dash">
        <div className="col">
            {isAdmin && (
              <Section
                className="grow"
                title={t('reports.revenue')}
                action={
                  <Group gap="xs" wrap="nowrap">
                  <CurrencyPicker currencies={d.currencies} value={d.shownCurrency} onChange={setCur} />
                  <SegmentedControl
                    size="xs"
                    value={chart}
                    onChange={(v) => setChart(v as 'month' | 'year')}
                    data={[
                      { value: 'month', label: t('reports.thisMonth') },
                      { value: 'year', label: t('dashboard.twelveMonths') }
                    ]}
                  />
                  </Group>
                }
              >
                <div className="dash-chart" style={{ flex: 1, minHeight: 120, position: 'relative', direction: 'ltr' }}>
                  <div style={{ position: 'absolute', inset: 0 }}>
                  <ResponsiveContainer>
                    <BarChart data={chartData} margin={{ left: -10, right: 4, top: 4 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="label" fontSize={11} interval="preserveStartEnd" tickLine={false} axisLine={false} />
                      <YAxis fontSize={11} width={56} tickLine={false} axisLine={false} tickFormatter={axisMoney} />
                      <Tooltip formatter={(v: number) => money(v, d.shownCurrency)} cursor={{ fill: 'var(--mantine-color-gray-light)' }} />
                      <Bar isAnimationActive={false} name={t('reports.revenue')} dataKey="revenue" maxBarSize={28} radius={[4, 4, 0, 0]}>
                        {/* Today (or this month) in black, the days before it quiet. */}
                        {chartData.map((x, i) => <Cell key={x.label} fill={i === chartData.length - 1 ? 'var(--mantine-primary-color-filled)' : 'var(--chart-quiet)'} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                  </div>
                </div>
              </Section>
            )}
            {can('invoices') && <Section
              className={isAdmin ? 'sales-card' : 'grow sales-card'}
              title={t('dashboard.recentSales')}
              action={
                <Button size="compact-sm" variant="subtle" rightSection={<Chevron size={14} />} onClick={() => nav('/invoices')}>
                  {t('dashboard.viewAll')}
                </Button>
              }
            >
              {d.recentSales.length === 0 ? (
                <Empty icon={<Receipt size={30} strokeWidth={1.4} />} text={t('common.none')}>
                  <Button size="compact-sm" variant="light" leftSection={<Plus size={14} />} onClick={() => nav('/new')}>
                    {t('nav.newSale')}
                  </Button>
                </Empty>
              ) : (
                // The last sales as small receipts side by side (owner chose B): one row next to the chart, so nothing is
                // ever cut; staff (no chart) see them all, in as many rows as it takes.
                <div className={isAdmin ? 'sale-tiles one-row' : 'sale-tiles'}>
                  {d.recentSales.map((s) => {
                    const remaining = Math.round((s.total - s.paid) * 100) / 100
                    return (
                      <UnstyledButton key={s.invoice_id} className="sale-tile" onClick={() => setInvoiceId(s.invoice_id)}>
                        <Text fw={600} size="lg" className="num" truncate>{money(s.total, s.currency)}</Text>
                        <Group gap={6} wrap="nowrap" justify="space-between">
                          <Text size="sm" truncate>{s.patient_name}</Text>
                          {remaining > 0 ? (
                            <Badge size="sm" variant="light" color="red" style={{ flexShrink: 0 }}>
                              {money(remaining, s.currency)} {t('dashboard.left')}
                            </Badge>
                          ) : (
                            <Badge size="sm" variant="light" color="teal" style={{ flexShrink: 0 }}>{t('invoice.payFull')}</Badge>
                          )}
                        </Group>
                        <Text size="xs" c="dimmed" className="num" truncate>{docNo(s.number)} · {s.date}</Text>
                      </UnstyledButton>
                    )
                  })}
                </div>
              )}
            </Section>}
        </div>
        <div className="col">
            {(can('inventory') || can('patients')) && <Section
              className="whole"
              title={t('dashboard.needsAttention')}
              action={
                attention.length > 0 && (
                  <Badge variant="light" color="orange">
                    {attention.length}
                  </Badge>
                )
              }
            >
              {attention.length === 0 ? (
                <div className="all-good"><OkText>{t('dashboard.allGood')}</OkText></div>
              ) : (
                <div className="rows attention">
                  {attention.slice(0, 8).map((a) => (
                    <UnstyledButton key={a.key} onClick={a.onClick}>
                      <Group wrap="nowrap" gap="sm" justify="space-between">
                        <Group wrap="nowrap" gap={8} style={{ minWidth: 0 }}>
                          {a.icon}
                          <Text size="sm" truncate>
                            {a.text}
                          </Text>
                        </Group>
                        {a.badge}
                      </Group>
                    </UnstyledButton>
                  ))}
                  {attention.length > 8 && (
                    <Text size="xs" c="dimmed">
                      +{attention.length - 8}
                    </Text>
                  )}
                </div>
              )}
            </Section>}
            {appointments}
        </div>
      </div>

      <PatientForm opened={newPatient} onClose={() => setNewPatient(false)} onSaved={(id) => nav(`/patients/${id}`)} />
      <InvoiceDrawer invoiceId={invoiceId} onClose={() => setInvoiceId(null)} />
    </Stack>
  )
}
