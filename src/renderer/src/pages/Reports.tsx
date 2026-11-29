import { CurrencyPicker } from '../components/CurrencyPicker'
import { PageLoader } from '../components/Loading'
import { useLiveTick } from '../live'
import { useEffect, useState, type ReactNode } from 'react'
import { Card, Center, Group, Progress, SegmentedControl, Stack, Text } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import type { Amounts, ReportData } from '@shared/types'
import { call, showError } from '../api'
import { addDays, amountsText, money, parseYmd, qty, today, ymd } from '../format'
import { Amount } from '../components/Amount'
import { PageHeader } from '../components/common'

function presets(): Record<string, [string, string]> {
  const d = new Date()
  const first = new Date(d.getFullYear(), d.getMonth(), 1)
  const lastStart = new Date(d.getFullYear(), d.getMonth() - 1, 1)
  const lastEnd = new Date(d.getFullYear(), d.getMonth(), 0)
  return {
    month: [ymd(first)!, today()],
    last: [ymd(lastStart)!, ymd(lastEnd)!],
    year: [`${d.getFullYear()}-01-01`, today()]
  }
}

function Box({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }): JSX.Element {
  return (
    <Card withBorder className={className}>
      <Group justify="space-between" mb="xs">
        <Text fw={600}>{title}</Text>
        {action}
      </Group>
      {children}
    </Card>
  )
}

/** Name and value with a bar showing its share of the biggest one. */
function BarList({ rows }: { rows: { key: string; name: string; n: number; note?: string; value: string }[] }): JSX.Element {
  const { t } = useTranslation()
  const max = Math.max(...rows.map((r) => r.n), 0)
  if (rows.length === 0) {
    return (
      <Center style={{ flex: 1 }} py="md">
        <Text size="sm" c="dimmed">{t('common.none')}</Text>
      </Center>
    )
  }
  return (
    <Stack gap={10}>
      {rows.map((r) => (
        <div key={r.key}>
          <Group justify="space-between" wrap="nowrap" gap="sm">
            <Text size="sm" truncate>{r.name}</Text>
            <Group gap={10} wrap="nowrap" style={{ flexShrink: 0 }}>
              {r.note && <Text size="xs" c="dimmed" className="num">{r.note}</Text>}
              <Text size="sm" fw={600} className="num">{r.value}</Text>
            </Group>
          </Group>
          {max > 0 && <Progress value={(r.n / max) * 100} size={6} mt={4} />}
        </div>
      ))}
    </Stack>
  )
}

/** Every day of the range, so quiet days show as gaps. Long ranges keep only the days with sales. */
function everyDay(rows: ReportData['revenueByDay'], from: string, to: string): ReportData['revenueByDay'] {
  const out: ReportData['revenueByDay'] = []
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (out.length >= 62) return rows
    out.push(rows.find((r) => r.day === day) ?? { day, revenue: 0 })
  }
  return out
}

export default function Reports(): JSX.Element {
  const { t } = useTranslation()
  const [preset, setPreset] = useState('month')
  const [range, setRange] = useState<[string, string]>(presets().month)
  const [d, setD] = useState<ReportData | null>(null)
  const [cur, setCur] = useState('')
  const tick = useLiveTick()

  useEffect(() => {
    call<ReportData>('reports:get', { from: range[0], to: range[1], currency: cur }).then(setD).catch(showError)
  }, [range, tick, cur])

  const empty = <Text size="sm" c="dimmed" ta="center" py="xl">{t('common.none')}</Text>
  // Bars compare amounts of one currency only.
  const inShown = (a: Amounts): number => a.find((x) => x.currency === d?.shownCurrency)?.amount ?? 0
  const unit = (u: string): string => t(`inventory.units.${u}`, u)

  return (
    <Stack gap="sm" className="fill">
      <PageHeader title={t('reports.title')}>
        <SegmentedControl
          value={preset}
          onChange={(v) => {
            setPreset(v)
            if (v !== 'custom') setRange(presets()[v])
          }}
          data={[
            { value: 'month', label: t('reports.thisMonth') },
            { value: 'last', label: t('reports.lastMonth') },
            { value: 'year', label: t('reports.thisYear') },
            { value: 'custom', label: '…' }
          ]}
        />
        {preset === 'custom' && (
          <DatePickerInput
            type="range"
            valueFormat="YYYY-MM-DD"
            value={[parseYmd(range[0]), parseYmd(range[1])]}
            onChange={(v) => {
              const [a, b] = v as [Date | null, Date | null]
              if (a && b) setRange([ymd(a)!, ymd(b)!])
            }}
            w={260}
          />
        )}
      </PageHeader>

      {!d && <PageLoader />}
      {d && (
        <>
          <div className="stats">
            {([
              [t('reports.revenue'), <Amount a={d.totals.revenue} stacked />],
              [t('reports.invoiced'), <Amount a={d.totals.invoiced} stacked />],
              [t('reports.discounts'), <Amount a={d.totals.discounts} stacked />],
              [t('reports.invoices'), String(d.totals.invoices)],
              [t('reports.stockCost'), money(d.totals.stockCost)]
            ] as [string, ReactNode][]).map(([k, v]) => (
              <Card withBorder key={k}>
                <Text size="sm" c="dimmed">{k}</Text>
                <Text fw={700} size="lg" className="num" component="div">{v}</Text>
              </Card>
            ))}
          </div>

          <Box title={t('reports.byDay')} action={<CurrencyPicker currencies={d.currencies} value={d.shownCurrency} onChange={setCur} />}>
            {d.revenueByDay.length === 0 ? empty : (
              <div style={{ width: '100%', height: 190, direction: 'ltr' }}>
                <ResponsiveContainer>
                  <BarChart data={everyDay(d.revenueByDay, range[0], range[1])}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="day" fontSize={11} tickFormatter={(v: string) => v.slice(5)} />
                    <YAxis fontSize={11} width={70} />
                    <Tooltip formatter={(v: number) => money(v, d.shownCurrency)} cursor={{ fill: 'var(--mantine-color-gray-light)' }} />
                    <Bar isAnimationActive={false} name={t('reports.revenue')} dataKey="revenue" fill="var(--mantine-primary-color-filled)" maxBarSize={28} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Box>

          <div className="insights fill">
            <Box title={t('reports.topServices')} className="half">
              <BarList rows={d.topServices.map((s) => ({ key: s.name, name: s.name, n: inShown(s.total), note: `${qty(s.count)}×`, value: amountsText(s.total) }))} />
            </Box>
            <Box title={t('reports.productUsage')} className="half">
              <BarList rows={d.productUsage.map((s) => ({ key: s.name, name: s.name, n: inShown(s.total), note: `${qty(s.qty)} ${unit(s.unit)}`, value: amountsText(s.total) }))} />
            </Box>
            <Box title={t('reports.byMethod')}>
              <BarList rows={d.byMethod.map((m) => ({ key: m.method, name: t(`invoice.methods.${m.method}`, m.method), n: inShown(m.total), value: amountsText(m.total) }))} />
            </Box>
            <Box title={t('reports.referral')}>
              <BarList rows={d.referral.map((r) => ({ key: r.source, name: r.source === '-' ? t('reports.noSource') : t(`patients.referral.${r.source}`, r.source), n: r.count, value: String(r.count) }))} />
            </Box>
            <Box title={t('reports.waste')}>
              {/* Different units can't be compared, so no bars here. */}
              <BarList rows={d.waste.map((w) => ({ key: w.name, name: w.name, n: 0, value: `${qty(w.qty)} ${unit(w.unit)}` }))} />
            </Box>
          </div>
        </>
      )}
    </Stack>
  )
}
