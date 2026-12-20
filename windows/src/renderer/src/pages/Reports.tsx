import { CurrencyPicker } from '../components/CurrencyPicker'
import { ReportsSkeleton } from '../components/Loading'
import { useLiveTick } from '../live'
import { useEffect, useState, type ReactNode } from 'react'
import { Badge, Card, SegmentedControl, Stack, Tabs, Text } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDownRight, ArrowUpRight, ChartLine, CircleCheck, Megaphone, Package, Stethoscope, Wallet } from 'lucide-react'
import { Empty } from '../components/Empty'
import { useTranslation } from 'react-i18next'
import type { Amounts, ProfitData, ReportData } from '@shared/types'
import { call, showError } from '../api'
import { addDays, amountsText, axisMoney, money, parseYmd, qty, today, ymd } from '../format'
import { L } from '../components/FieldLabel'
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

/** The period just before, to compare with: the month before for a month, otherwise as many days right before. */
function before(preset: string, [a, b]: [string, string]): [string, string] {
  const start = parseYmd(a)!
  if (preset === 'month' || preset === 'last') {
    // The same days of the month before (1st to today vs 1st to the same day last month).
    const from = new Date(start.getFullYear(), start.getMonth() - 1, 1)
    const end = parseYmd(b)!
    const last = new Date(from.getFullYear(), from.getMonth() + 1, 0).getDate()
    return [ymd(from)!, ymd(new Date(from.getFullYear(), from.getMonth(), Math.min(end.getDate(), last)))!]
  }
  if (preset === 'year') {
    const end = parseYmd(b)!
    return [`${start.getFullYear() - 1}-01-01`, ymd(new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()))!]
  }
  const days = Math.round((parseYmd(b)!.getTime() - start.getTime()) / 864e5) + 1
  const end = addDays(a, -1)
  return [addDays(end, -(days - 1)), end]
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

const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 100) : 0)

/** Up or down compared with the period before; nothing when there is nothing to compare with. */
function Change({ now, then, label }: { now: number; then: number | null; label: string }): JSX.Element | null {
  if (then === null || then <= 0) return null
  const p = Math.round(((now - then) / then) * 100)
  const up = p >= 0
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <div className="change" data-tone={p === 0 ? undefined : up ? 'good' : 'bad'}>
      <Icon size={14} strokeWidth={2.2} />
      <span className="num">{Math.abs(p)}%</span>
      <span className="change-vs">{label}</span>
    </div>
  )
}

/** Three short facts in plain words at the top of each tab. */
function Facts({ items }: { items: { big: ReactNode; small: ReactNode; tone?: 'good' | 'bad' }[] }): JSX.Element {
  return (
    <div className="facts">
      {items.map((x, i) => (
        <div className="fact" key={i} data-tone={x.tone}>
          <Text fw={600} size="lg" className="num" truncate>{x.big}</Text>
          <Text size="xs" c="dimmed" truncate>{x.small}</Text>
        </div>
      ))}
    </div>
  )
}

/** Nothing yet: a soft tile with an icon, a line in plain words, and what will fill it. */
function Nothing({ icon, title, hint, good }: { icon: ReactNode; title: string; hint?: string; good?: boolean }): JSX.Element {
  return (
    <Empty>
      <div className="empty-tile" data-good={good || undefined}>{icon}</div>
      <Text size="sm" fw={600} c="var(--mantine-color-text)" ta="center">{title}</Text>
      {hint && <Text size="xs" c="dimmed" ta="center" maw={260}>{hint}</Text>}
    </Empty>
  )
}

/** A ranked list: place, name, a note (how many), a bar against the first, and the value. */
function Ranked({ rows, empty }: { rows: { key: string; name: string; n: number; note?: string; value: string }[]; empty: ReactNode }): JSX.Element {
  const max = Math.max(...rows.map((r) => r.n), 0)
  if (rows.length === 0) return <>{empty}</>
  return (
    <div className="ranked">
      {rows.map((r, i) => (
        <div className="rank-row" key={r.key}>
          <span className="rank-no num">{i + 1}</span>
          <Text size="sm" truncate className="rank-name">{r.name}</Text>
          <span className="rank-note num">{r.note}</span>
          <div className="track">{max > 0 && <i style={{ width: `${(r.n / max) * 100}%` }} data-first={i === 0 || undefined} />}</div>
          <Text size="sm" fw={600} className="num rank-value">{r.value}</Text>
        </div>
      ))}
    </div>
  )
}

/** Profit as a waterfall: sales and services build up, costs and waste come down, what is left is the profit. */
function Profit({ d, cur }: { d: ProfitData; cur: string }): JSX.Element {
  const { t } = useTranslation()
  const sold = d.productSales + d.serviceSales
  const steps: { name: string; lo: number; hi: number; sign: string; v: number; kind: 'up' | 'down' | 'total' }[] = [
    { name: t('profit.products'), lo: 0, hi: d.productSales, sign: '+', v: d.productSales, kind: 'up' },
    { name: t('profit.services'), lo: d.productSales, hi: sold, sign: '+', v: d.serviceSales, kind: 'up' },
    { name: t('profit.cost'), lo: sold - d.cost, hi: sold, sign: '−', v: d.cost, kind: 'down' },
    { name: t('profit.waste'), lo: sold - d.cost - d.waste, hi: sold - d.cost, sign: '−', v: d.waste, kind: 'down' },
    { name: t('profit.profit'), lo: Math.min(0, d.profit), hi: Math.max(0, d.profit), sign: d.profit < 0 ? '−' : '', v: d.profit, kind: 'total' }
  ]
  const data = steps.map((s) => ({ ...s, range: [s.lo, s.hi] as [number, number] }))
  const fill = (s: (typeof steps)[number]): string =>
    s.kind === 'up' ? 'var(--cm-chart-1)' : s.kind === 'down' ? 'var(--cm-chart-3)' : s.v < 0 ? 'var(--mantine-color-red-6)' : 'var(--mantine-color-green-7)'
  const products = [...d.products].filter((p) => p.sales > 0 || p.waste > 0).sort((a, b) => b.profit - a.profit)
  const unknown = d.products.filter((p) => p.unknownQty > 0)
  return (
    <div className="insight-split">
      <div className="chart-fill">
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 22, right: 8, left: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="name" fontSize={11} tickLine={false} axisLine={false} interval={0} />
            <YAxis fontSize={11} width={56} tickLine={false} axisLine={false} tickFormatter={axisMoney} />
            <Tooltip cursor={{ fill: 'var(--mantine-color-gray-light)' }} content={({ active, payload }) => {
              const s = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined
              return s ? <div className="chart-tip"><b>{s.name}</b><span className="num">{s.sign}{money(Math.abs(s.v), cur)}</span></div> : null
            }} />
            <Bar dataKey="range" isAnimationActive={false} maxBarSize={64} radius={[4, 4, 0, 0]}
              label={(p: { x: number; y: number; width: number; index: number }) => {
                const s = steps[p.index]
                return <text x={p.x + p.width / 2} y={p.y - 7} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--mantine-color-text)">{s.sign}{axisMoney(Math.abs(s.v))}</text>
              }}>
              {data.map((s) => <Cell key={s.name} fill={fill(s)} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="insight-col">
        <Text fw={600} size="sm" mb={10}>{t('reports.f.marginPerProduct')}</Text>
        <div className="insight-rows">
          {products.length === 0 && <Nothing icon={<Package size={18} />} title={t('reports.f.emptyProducts')} />}
          {products.map((p) => {
            const m = pct(p.profit, p.sales)
            return (
              <div className="margin-row" key={p.id}>
                <div className="margin-top">
                  <Text size="sm" truncate>{p.name} {p.unknownQty > 0 && <Badge size="xs" variant="light" color="orange">{t('profit.noCost')}</Badge>}</Text>
                  <Text size="sm" fw={600} className="num" c={p.profit < 0 ? 'red' : undefined}>{p.sales > 0 ? `${m}%` : '—'}</Text>
                </div>
                <div className="track"><i style={{ width: `${Math.max(0, Math.min(100, m))}%` }} data-first /></div>
                <Text size="xs" c="dimmed" className="num">{money(p.profit, cur)}</Text>
              </div>
            )
          })}
          {unknown.length > 0 && <Text size="xs" c="orange.8" mt="xs">{t('profit.unknown', { names: unknown.map((p) => p.name).join(' · ') })}</Text>}
          {(d.other.length > 0 || d.otherCost > 0) && <Text size="xs" c="dimmed" mt="xs">{t('profit.other', { sales: amountsText(d.other), cost: money(d.otherCost) })}</Text>}
        </div>
      </div>
    </div>
  )
}

export default function Reports(): JSX.Element {
  const { t, i18n } = useTranslation()
  const [preset, setPreset] = useState('month')
  const [range, setRange] = useState<[string, string]>(presets().month)
  const [d, setD] = useState<ReportData | null>(null)
  const [prev, setPrev] = useState<ReportData | null>(null)
  const [cur, setCur] = useState('')
  const tick = useLiveTick()
  const back = before(preset, range)

  useEffect(() => {
    call<ReportData>('reports:get', { from: range[0], to: range[1], currency: cur }).then(setD).catch(showError)
    // The period before, only to compare (no error on screen if it fails: the arrows just don't show).
    call<ReportData>('reports:get', { from: back[0], to: back[1], currency: cur }).then(setPrev).catch(() => setPrev(null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, tick, cur, preset])

  const lang = i18n.language === 'ar' ? 'ar-EG-u-nu-latn' : 'en'
  const weekday = (day: string, style: 'short' | 'long'): string => new Intl.DateTimeFormat(lang, { weekday: style }).format(parseYmd(day)!)
  const dayName = (day: string): string => new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short' }).format(parseYmd(day)!)
  const vs = preset === 'month' || preset === 'last' ? t('reports.f.vsLastMonth') : preset === 'year' ? t('reports.f.vsLastYear') : t('reports.f.vsBefore')

  return (
    <Stack gap="sm" className="fill fits dash-page">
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

      {!d && <ReportsSkeleton />}
      {d && <Body d={d} prev={prev} range={range} back={back} vs={vs} weekday={weekday} dayName={dayName} setCur={setCur} />}
    </Stack>
  )
}

function Body({ d, prev, range, back, vs, weekday, dayName, setCur }: {
  d: ReportData
  prev: ReportData | null
  range: [string, string]
  back: [string, string]
  vs: string
  weekday: (day: string, style: 'short' | 'long') => string
  dayName: (day: string) => string
  setCur: (c: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const cur = d.shownCurrency
  // Bars and facts compare amounts of one currency only (nothing is ever converted).
  const inShown = (a: Amounts | undefined): number => a?.find((x) => x.currency === cur)?.amount ?? 0
  const was = (f: (r: ReportData) => number): number | null => (prev && prev.shownCurrency === cur ? f(prev) : null)
  const unit = (u: string): string => t(`inventory.units.${u}`, u)

  // ---- the days ----
  const days = everyDay(d.revenueByDay, range[0], range[1])
  const before = prev ? everyDay(prev.revenueByDay, back[0], back[1]) : []
  const line = days.map((x, i) => ({ day: x.day, now: x.revenue, then: before[i]?.revenue ?? null }))
  const best = d.revenueByDay.reduce<ReportData['revenueByDay'][number] | null>((b, x) => (!b || x.revenue > b.revenue ? x : b), null)
  // Saturday first, as the clinic's week starts.
  const order = [6, 0, 1, 2, 3, 4, 5]
  const byWeekday = order.map((w) => ({ w, total: d.revenueByDay.filter((x) => parseYmd(x.day)!.getDay() === w).reduce((s, x) => s + x.revenue, 0), day: d.revenueByDay.find((x) => parseYmd(x.day)!.getDay() === w)?.day ?? null }))
  const topWeek = byWeekday.reduce((b, x) => (x.total > b.total ? x : b), byWeekday[0])
  const weekMax = Math.max(...byWeekday.map((x) => x.total), 0)
  const revenue = inShown(d.totals.revenue)
  const revenueBefore = was((r) => inShown(r.totals.revenue))
  const change = revenueBefore && revenueBefore > 0 ? Math.round(((revenue - revenueBefore) / revenueBefore) * 100) : null
  // A name for each day of the week, from any date that falls on it.
  const wkName = (w: number, style: 'short' | 'long'): string => weekday(ymd(new Date(2026, 0, 3 + ((w + 1) % 7)))!, style)

  // ---- services and products ----
  const serviceTotal = d.topServices.reduce((s, x) => s + inShown(x.total), 0)
  const services = [...d.topServices].sort((a, b) => inShown(b.total) - inShown(a.total))
  const mostDone = d.topServices.reduce<ReportData['topServices'][number] | null>((b, x) => (!b || x.count > b.count ? x : b), null)
  const products = [...d.productUsage].sort((a, b) => inShown(b.total) - inShown(a.total))
  const share = services.slice(0, 4).map((s) => ({ name: s.name, n: inShown(s.total) }))
  const rest = serviceTotal - share.reduce((s, x) => s + x.n, 0)
  if (rest > 0) share.push({ name: t('reports.f.other'), n: rest })

  // ---- payments and sources ----
  const methods = [...d.byMethod].sort((a, b) => inShown(b.total) - inShown(a.total))
  const paid = methods.reduce((s, m) => s + inShown(m.total), 0)
  const ring = methods.slice(0, 3).map((m) => ({ name: t(`invoice.methods.${m.method}`, m.method), n: inShown(m.total) }))
  const ringRest = paid - ring.reduce((s, x) => s + x.n, 0)
  if (ringRest > 0) ring.push({ name: t('reports.f.other'), n: ringRest })
  const sources = [...d.referral].sort((a, b) => b.count - a.count)
  const srcName = (s: string): string => (s === '-' ? t('reports.noSource') : t(`patients.referral.${s}`, s))
  const sold = d.profit.productSales + d.profit.serviceSales
  const loser = [...d.profit.products].filter((p) => p.sales > 0 && p.profit < 0).sort((a, b) => a.profit - b.profit)[0]
  const winner = [...d.profit.products].filter((p) => p.sales > 0).sort((a, b) => b.profit - a.profit)[0]

  const nothing = d.revenueByDay.length === 0 && d.topServices.length === 0 && d.productUsage.length === 0 && d.totals.invoices === 0
  // Only facts that say something: a box with a dash in it is noise.
  const Tell = ({ items }: Parameters<typeof Facts>[0]): JSX.Element | null => {
    const real = items.filter((x) => x.big !== '—')
    return nothing || real.length === 0 ? null : <Facts items={real} />
  }
  const stats: [string, ReactNode, ReactNode][] = [
    [t('reports.revenue'), <Amount a={d.totals.revenue} stacked />, <Change now={revenue} then={revenueBefore} label={vs} />],
    [t('reports.invoiced'), <Amount a={d.totals.invoiced} stacked />, <Change now={inShown(d.totals.invoiced)} then={was((r) => inShown(r.totals.invoiced))} label={vs} />],
    [t('reports.discounts'), <Amount a={d.totals.discounts} stacked />, null],
    [t('reports.invoices'), String(d.totals.invoices), <Change now={d.totals.invoices} then={was((r) => r.totals.invoices)} label={vs} />],
    [t('reports.stockCost'), money(d.totals.stockCost), null]
  ]

  return (
    <>
      <div className="stats insight-stats">
        {stats.map(([k, v, c]) => (
          <Card withBorder key={k}>
            <Text size="xs" c="dimmed">{k}</Text>
            <Text fw={600} size="xl" className="num" component="div" lh={1.25}>{v}</Text>
            {c}
          </Card>
        ))}
      </div>

      <Tabs className="fill fits insights-tabs" defaultValue="day" keepMounted={false}>
        <Card withBorder className="fill">
          <Tabs.List className="navbar">
            <Tabs.Tab value="day">{t('reports.byDay')}</Tabs.Tab>
            <Tabs.Tab value="profit"><L k="profit.title" /></Tabs.Tab>
            <Tabs.Tab value="items">{t('reports.tabItems')}</Tabs.Tab>
            <Tabs.Tab value="more">{t('reports.tabMore')}</Tabs.Tab>
            <div className="tabs-end"><CurrencyPicker currencies={d.currencies} value={cur} onChange={setCur} /></div>
          </Tabs.List>

          <Tabs.Panel value="day" pt="md">
            <Tell items={[
              change === null
                ? { big: money(revenue, cur), small: t('reports.f.collected') }
                : { big: `${change >= 0 ? '+' : '−'}${Math.abs(change)}%`, small: vs, tone: change >= 0 ? 'good' : 'bad' },
              { big: topWeek.total > 0 ? wkName(topWeek.w, 'long') : '—', small: t('reports.f.busiest') },
              { big: best ? money(best.revenue, cur) : '—', small: best ? t('reports.f.bestDay', { date: dayName(best.day) }) : t('common.none') }
            ]} />
            {d.revenueByDay.length === 0 ? <Nothing icon={<ChartLine size={18} />} title={t('reports.f.emptyDay')} hint={t('reports.f.emptyDayHint')} /> : (
              <div className="insight-split">
                <div className="chart-fill">
                  <ResponsiveContainer>
                    <AreaChart data={line} margin={{ top: 22, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="cm-area" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0" stopColor="var(--cm-chart-1)" stopOpacity={0.16} />
                          <stop offset="1" stopColor="var(--cm-chart-1)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="day" fontSize={11} tickFormatter={(v: string) => v.slice(5)} tickLine={false} axisLine={false} minTickGap={24} />
                      <YAxis fontSize={11} width={56} tickLine={false} axisLine={false} tickFormatter={axisMoney} />
                      <Tooltip content={({ active, payload }) => {
                        const p = active ? (payload?.[0]?.payload as (typeof line)[number] | undefined) : undefined
                        return p ? (
                          <div className="chart-tip">
                            <b>{dayName(p.day)}</b>
                            <span className="num">{money(p.now, cur)}</span>
                            {p.then !== null && <span className="num dim">{t('reports.f.before')}: {money(p.then, cur)}</span>}
                          </div>
                        ) : null
                      }} />
                      {prev && <Area isAnimationActive={false} type="monotone" dataKey="then" stroke="var(--cm-chart-2)" strokeWidth={2} strokeDasharray="5 4" fill="none" dot={false} activeDot={false} />}
                      <Area isAnimationActive={false} type="monotone" dataKey="now" stroke="var(--cm-chart-1)" strokeWidth={2} fill="url(#cm-area)" dot={false} activeDot={{ r: 4 }} />
                      {best && best.revenue > 0 && line.some((x) => x.day === best.day) && (
                        <ReferenceDot x={best.day} y={best.revenue} r={5} fill="var(--cm-chart-1)" stroke="var(--mantine-color-body)" strokeWidth={2}
                          label={{ value: t('reports.f.best'), position: line.findIndex((x) => x.day === best.day) > line.length * 0.75 ? 'left' : 'top', fontSize: 12, fontWeight: 600, fill: 'var(--mantine-color-text)' }} />
                      )}
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <div className="insight-col">
                  <Text fw={600} size="sm" mb={10}>{t('reports.f.byWeekday')}</Text>
                  <div className="weekdays">
                    {byWeekday.map((x) => (
                      <div className="wk-row" key={x.w}>
                        <Text size="xs" c="dimmed" className="wk-name">{wkName(x.w, 'short')}</Text>
                        <div className="track"><i style={{ width: `${weekMax > 0 ? (x.total / weekMax) * 100 : 0}%` }} data-first={(x.w === topWeek.w && x.total > 0) || undefined} /></div>
                      </div>
                    ))}
                  </div>
                  {prev && (
                    <div className="chart-legend">
                      <span><i className="key-line" />{t('reports.f.now')}</span>
                      <span><i className="key-line dashed" />{t('reports.f.before')}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </Tabs.Panel>

          <Tabs.Panel value="profit" pt="md">
            <Tell items={[
              { big: money(d.profit.profit, cur), small: t('reports.f.profit'), tone: d.profit.profit < 0 ? 'bad' : undefined },
              { big: sold > 0 ? `${pct(d.profit.profit, sold)}%` : '—', small: t('reports.f.margin') },
              loser
                ? { big: loser.name, small: t('reports.f.underCost'), tone: 'bad' }
                : { big: winner?.name ?? '—', small: t('reports.f.earnsMost') }
            ]} />
            {sold > 0 || d.profit.cost > 0 || d.profit.waste > 0
              ? <Profit d={d.profit} cur={cur} />
              : <Nothing icon={<ChartLine size={18} />} title={t('reports.f.emptyProfit')} hint={t('reports.f.emptyDayHint')} />}
          </Tabs.Panel>

          <Tabs.Panel value="items" pt="md">
            <Tell items={[
              { big: services[0]?.name ?? '—', small: services[0] ? t('reports.f.incomeShare', { p: pct(inShown(services[0].total), serviceTotal) }) : t('common.none') },
              { big: mostDone?.name ?? '—', small: mostDone ? t('reports.f.mostDone', { n: qty(mostDone.count) }) : t('common.none') },
              { big: products[0]?.name ?? '—', small: t('reports.f.mostUsed') }
            ]} />
            <div className="insight-cols">
              <div className="insight-col">
                {services.length === 0 ? <Nothing icon={<Stethoscope size={18} />} title={t('reports.f.emptyServices')} /> : <>
                {serviceTotal > 0 && (
                  <>
                    <Text fw={600} size="sm" mb={8}>{t('reports.f.shareTitle')}</Text>
                    <div className="share-bar">{share.map((s, i) => <i key={s.name} style={{ flex: s.n, background: `var(--cm-chart-${Math.min(i + 1, 5)})` }} />)}</div>
                    <div className="share-keys">{share.slice(0, 3).map((s, i) => <span key={s.name}><i style={{ background: `var(--cm-chart-${i + 1})` }} />{s.name} <b className="num">{pct(s.n, serviceTotal)}%</b></span>)}</div>
                  </>
                )}
                <Text fw={600} size="sm" mt={serviceTotal > 0 ? 'md' : 0} mb={4}>{t('reports.topServices')}</Text>
                <div className="insight-rows">
                  <Ranked rows={services.map((s) => ({ key: s.name, name: s.name, n: inShown(s.total), note: `${qty(s.count)}×`, value: amountsText(s.total) }))} empty={null} />
                </div>
                </>}
              </div>
              <div className="insight-col">
                <Text fw={600} size="sm" mb={4}>{t('reports.productUsage')}</Text>
                <div className="insight-rows">
                  <Ranked rows={products.map((s) => ({ key: s.name, name: s.name, n: inShown(s.total), note: `${qty(s.qty)} ${unit(s.unit)}`, value: amountsText(s.total) }))} empty={<Nothing icon={<Package size={18} />} title={t('reports.f.emptyProducts')} />} />
                </div>
              </div>
            </div>
          </Tabs.Panel>

          <Tabs.Panel value="more" pt="md">
            <Tell items={[
              methods[0] ? { big: `${pct(inShown(methods[0].total), paid)}%`, small: t('reports.f.paidBy', { method: t(`invoice.methods.${methods[0].method}`, methods[0].method) }) } : { big: '—', small: t('common.none') },
              { big: sources[0] ? srcName(sources[0].source) : '—', small: t('reports.f.topSource') },
              d.profit.waste > 0 ? { big: money(d.profit.waste, cur), small: t('reports.f.thrown'), tone: 'bad' } : { big: '0', small: t('reports.f.nothingThrown') }
            ]} />
            <div className="insight-cols three">
              <div className="insight-col">
                <Text fw={600} size="sm" mb={8}>{t('reports.byMethod')}</Text>
                {paid > 0 ? (
                  <div className="ring">
                    <div className="ring-chart">
                      <ResponsiveContainer>
                        <PieChart>
                          <Pie data={ring} dataKey="n" nameKey="name" innerRadius="72%" outerRadius="100%" paddingAngle={2} stroke="none" isAnimationActive={false} startAngle={90} endAngle={-270}>
                            {ring.map((s, i) => <Cell key={s.name} fill={`var(--cm-chart-${i === 0 ? 1 : i + 1})`} />)}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="ring-mid"><Text fw={600} className="num">{axisMoney(paid)}</Text><Text size="xs" c="dimmed">{cur}</Text></div>
                    </div>
                    <div className="ring-keys">
                      {ring.map((s, i) => <div key={s.name}><i style={{ background: `var(--cm-chart-${i === 0 ? 1 : i + 1})` }} /><Text size="sm" truncate>{s.name}</Text><b className="num">{pct(s.n, paid)}%</b></div>)}
                    </div>
                  </div>
                ) : <Nothing icon={<Wallet size={18} />} title={t('reports.f.emptyPay')} />}
              </div>
              <div className="insight-col">
                <Text fw={600} size="sm" mb={4}>{t('reports.referral')}</Text>
                <div className="insight-rows">
                  <Ranked rows={sources.map((r) => ({ key: r.source, name: srcName(r.source), n: r.count, value: String(r.count) }))} empty={<Nothing icon={<Megaphone size={18} />} title={t('reports.f.emptySources')} />} />
                </div>
              </div>
              <div className="insight-col">
                <Text fw={600} size="sm" mb={4}>{t('reports.waste')}</Text>
                <div className="insight-rows">
                  {/* Different units can't be compared, so no bars here. */}
                  <Ranked rows={d.waste.map((w) => ({ key: w.name, name: w.name, n: 0, value: `${qty(w.qty)} ${unit(w.unit)}` }))} empty={<Nothing good icon={<CircleCheck size={18} />} title={t('reports.f.emptyWaste')} />} />
                </div>
              </div>
            </div>
          </Tabs.Panel>
        </Card>
      </Tabs>
    </>
  )
}
