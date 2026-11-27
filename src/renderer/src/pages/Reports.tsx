import { CurrencyPicker } from '../components/CurrencyPicker'
import { ListSkeleton, PageLoader } from '../components/Loading'
import { useLiveTick } from '../live'
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Card, Group, SegmentedControl, SimpleGrid, Stack, Table, Text } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import type { ReportData } from '@shared/types'
import { call, showError } from '../api'
import { money, parseYmd, qty, today, ymd } from '../format'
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

function Box({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <Card withBorder>
      <Text fw={600} mb="sm">{title}</Text>
      {children}
    </Card>
  )
}

export default function Reports(): JSX.Element {
  const { t } = useTranslation()
  const [preset, setPreset] = useState('month')
  const [range, setRange] = useState<[string, string]>(presets().month)
  const [d, setD] = useState<ReportData | null>(null)
  const [cur, setCur] = useState('ALL')
  const tick = useLiveTick()

  useEffect(() => {
    call<ReportData>('reports:get', { from: range[0], to: range[1], currency: cur }).then(setD).catch(showError)
  }, [range, tick, cur])

  const empty = <Text size="sm" c="dimmed">{t('common.none')}</Text>

  return (
    <Stack>
      <PageHeader title={t('reports.title')}>
        {d && <CurrencyPicker currencies={d.currencies} value={cur} onChange={setCur} />}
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
          <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }} spacing="sm">
            {[
              [t('reports.revenue'), money(d.totals.revenue, d.shownCurrency)],
              [t('reports.invoiced'), money(d.totals.invoiced, d.shownCurrency)],
              [t('reports.discounts'), money(d.totals.discounts, d.shownCurrency)],
              [t('reports.invoices'), String(d.totals.invoices)],
              [t('reports.stockCost'), money(d.totals.stockCost)]
            ].map(([k, v]) => (
              <Card withBorder key={k}>
                <Text size="sm" c="dimmed">{k}</Text>
                <Text fw={700} size="lg" className="num">{v}</Text>
              </Card>
            ))}
          </SimpleGrid>

          <Box title={t('reports.byDay')}>
            {d.revenueByDay.length === 0 ? empty : (
              <div style={{ width: '100%', height: 240, direction: 'ltr' }}>
                <ResponsiveContainer>
                  <BarChart data={d.revenueByDay}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="day" fontSize={11} />
                    <YAxis fontSize={11} width={70} />
                    <Tooltip formatter={(v: number) => money(v, d.shownCurrency)} cursor={{ fill: 'var(--mantine-color-gray-light)' }} />
                    <Bar isAnimationActive={false} name={t('reports.revenue')} dataKey="revenue" fill="var(--mantine-primary-color-filled)" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Box>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
            <Box title={t('reports.topServices')}>
              {d.topServices.length === 0 ? empty : (
                <Table striped>
                  <Table.Tbody>
                    {d.topServices.map((s) => (
                      <Table.Tr key={s.name}>
                        <Table.Td>{s.name}</Table.Td>
                        <Table.Td className="num">{qty(s.count)}×</Table.Td>
                        <Table.Td className="num">{money(s.total, d.shownCurrency)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Box>
            <Box title={t('reports.productUsage')}>
              {d.productUsage.length === 0 ? empty : (
                <Table striped>
                  <Table.Tbody>
                    {d.productUsage.map((s) => (
                      <Table.Tr key={s.name}>
                        <Table.Td>{s.name}</Table.Td>
                        <Table.Td className="num">{qty(s.qty)} {s.unit}</Table.Td>
                        <Table.Td className="num">{money(s.total, d.shownCurrency)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Box>
            <Box title={t('reports.byMethod')}>
              {d.byMethod.length === 0 ? empty : (
                <Table striped>
                  <Table.Tbody>
                    {d.byMethod.map((m) => (
                      <Table.Tr key={m.method}>
                        <Table.Td>{t(`invoice.methods.${m.method}`, m.method)}</Table.Td>
                        <Table.Td className="num">{money(m.total, d.shownCurrency)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Box>
            <Box title={t('reports.referral')}>
              {d.referral.length === 0 ? empty : (
                <Table striped>
                  <Table.Tbody>
                    {d.referral.map((r) => (
                      <Table.Tr key={r.source}>
                        <Table.Td>{r.source === '-' ? '—' : t(`patients.referral.${r.source}`, r.source)}</Table.Td>
                        <Table.Td className="num">{r.count}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Box>
            <Box title={t('reports.waste')}>
              {d.waste.length === 0 ? empty : (
                <Table striped>
                  <Table.Tbody>
                    {d.waste.map((w) => (
                      <Table.Tr key={w.name}>
                        <Table.Td>{w.name}</Table.Td>
                        <Table.Td className="num">{qty(w.qty)} {w.unit}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Box>
          </SimpleGrid>
        </>
      )}
    </Stack>
  )
}
