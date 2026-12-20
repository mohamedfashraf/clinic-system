import { ListSkeleton } from '../components/Loading'
import { useLiveTick } from '../live'
import { useSession } from '../session'
import { L } from '../components/FieldLabel'
import { useCallback, useEffect, useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, Checkbox, Group, Pagination, Table, Text, TextInput } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { FileText as IconFile, Plus as IconPlus, Search as IconSearch } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Person } from '../components/Person'
import { DocNo } from '../components/DocNo'
import type { Invoice } from '@shared/types'
import { call, showError } from '../api'
import { TableBox } from '../components/TableBox'
import { money, parseYmd, ymd } from '../format'
import { PageHeader } from '../components/common'
import { Empty } from '../components/Empty'
import InvoiceDrawer from '../components/InvoiceDrawer'

const PAGE = 40

export default function Invoices(): JSX.Element {
  const { t } = useTranslation()
  const nav = useNavigate()
  const { can } = useSession()
  const [q, setQ] = useState('')
  const [range, setRange] = useState<[string | null, string | null]>([null, null])
  const [unpaid, setUnpaid] = useState(false)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<{ rows: Invoice[]; total: number }>({ rows: [], total: 0 })
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const tick = useLiveTick()

  const load = useCallback(() => {
    call<{ rows: Invoice[]; total: number }>('invoices:list', {
      q,
      from: range[0] ?? undefined,
      to: range[1] ?? undefined,
      unpaidOnly: unpaid,
      limit: PAGE,
      offset: (page - 1) * PAGE
    })
      .then((r) => {
          setData(r)
          setLoaded(true)
        })
      .catch(showError)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, range, unpaid, page, tick])

  // Typing in the search waits a moment (no search on every key); opening the page or changing anything else loads at once.
  const lastQ = useRef(q)
  useEffect(() => {
    const typing = q !== lastQ.current
    lastQ.current = q
    const h = setTimeout(load, typing ? 200 : 0)
    return () => clearTimeout(h)
  }, [load, q])

  return (
    <>
      <PageHeader title={t('nav.invoices')}>
        {can('sale') && <Button leftSection={<IconPlus size={18} />} onClick={() => nav('/new')}>
          {t('nav.newSale')}
        </Button>}
      </PageHeader>
      <Card withBorder className="fill fits">
        <Group mb="md" align="flex-end">
          <TextInput
            style={{ flex: '1 1 220px' }}
            leftSection={<IconSearch size={16} />}
            placeholder={`${t('common.search')}: ${t('common.name')} / ${t('common.phone')} / ${t('invoice.number')}`}
            value={q}
            onChange={(e) => {
              setQ(e.currentTarget.value)
              setPage(1)
            }}
          />
          <DatePickerInput
            type="range"
            w={{ base: '100%', sm: 260 }}
            clearable
            placeholder={`${t('common.from')} – ${t('common.to')}`}
            valueFormat="YYYY-MM-DD"
            value={[parseYmd(range[0]), parseYmd(range[1])]}
            onChange={(v) => {
              const [a, b] = v as [Date | null, Date | null]
              setRange([ymd(a), ymd(b)])
              setPage(1)
            }}
          />
          <Checkbox label={<L k="invoice.unpaidOnly" />} checked={unpaid} onChange={(e) => { setUnpaid(e.currentTarget.checked); setPage(1) }} mb={8} />
        </Group>
        <TableBox>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('invoice.patient')}</Table.Th>
                <Table.Th>{t('invoice.number')}</Table.Th>
                <Table.Th>{t('common.date')}</Table.Th>
                <Table.Th>{t('invoice.total')}</Table.Th>
                <Table.Th>{t('invoice.paid')}</Table.Th>
                <Table.Th>{t('invoice.remaining')}</Table.Th>
                <Table.Th>{t('invoice.createdBy')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.rows.map((i) => (
                <Table.Tr key={i.id} className="clickable-row" onClick={() => setOpen(i.id)} style={{ opacity: i.status === 'void' ? 0.5 : 1 }}>
                  <Table.Td><Person name={i.patient_name} /></Table.Td>
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>
                    <DocNo n={i.number} /> {i.status === 'void' && <Badge size="xs" color="gray">{t('invoice.voided')}</Badge>}
                  </Table.Td>
                  <Table.Td className="num">{i.date}</Table.Td>
                  <Table.Td className="num">{money(i.total, i.currency)}</Table.Td>
                  <Table.Td className="num">{money(i.paid, i.currency)}</Table.Td>
                  <Table.Td>
                    {i.remaining > 0 ? (
                      <Badge color="red" variant="light" className="num">{money(i.remaining, i.currency)}</Badge>
                    ) : (
                      i.status === 'void' ? <Text size="sm" c="dimmed">—</Text> : <Badge color="teal" variant="light">{t('invoice.payFull')}</Badge>
                    )}
                  </Table.Td>
                  <Table.Td c="dimmed">{i.created_by_name}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {!loaded && <ListSkeleton />}
          {loaded && data.rows.length === 0 && (
            <Empty icon={<IconFile size={34} strokeWidth={1.4} />} text={t('common.none')}>
              {!q && !unpaid && can('sale') && <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => nav('/new')}>{t('nav.newSale')}</Button>}
            </Empty>
          )}
        </TableBox>
        {data.total > PAGE && (
          <Group justify="center" py="md" className="pages">
            <Pagination total={Math.ceil(data.total / PAGE)} value={page} onChange={setPage} />
          </Group>
        )}
      </Card>
      <InvoiceDrawer invoiceId={open} onClose={() => setOpen(null)} onChanged={load} />
    </>
  )
}
