import { ListSkeleton } from '../components/Loading'
import { Fragment, useEffect, useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Anchor, Badge, Button, Card, Group, Pagination, Table, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { Receipt as IconPaper, FolderOpen, Mail, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Person } from '../components/Person'
import { DocNo } from '../components/DocNo'
import type { ReceiptListRow } from '@shared/types'
import { call, showError } from '../api'
import { TableBox } from '../components/TableBox'
import { reasonText } from '../exceptions'
import { money, parseYmd, short, ymd } from '../format'
import { useLiveTick } from '../live'
import { useSession } from '../session'
import { PageHeader } from '../components/common'
import { Empty } from '../components/Empty'
import { ReceiptActions } from '../components/InvoiceDrawer'

const PAGE = 40

/** Every receipt in one place: search, filter by date, view / print / email / WhatsApp. */
export default function Receipts(): JSX.Element {
  const { t } = useTranslation()
  const nav = useNavigate()
  const { isAdmin, can } = useSession()
  const tick = useLiveTick()
  const [q, setQ] = useState('')
  const [range, setRange] = useState<[string | null, string | null]>([null, null])
  const [page, setPage] = useState(1)
  const [data, setData] = useState<{ rows: ReceiptListRow[]; total: number }>({ rows: [], total: 0 })
  const [loaded, setLoaded] = useState(false)

  // Typing in the search waits a moment (no search on every key); opening the page or changing anything else loads at once.
  const lastQ = useRef(q)
  useEffect(() => {
    const typing = q !== lastQ.current
    lastQ.current = q
    const h = setTimeout(() => {
      call<{ rows: ReceiptListRow[]; total: number }>('receipts:list', {
        q,
        from: range[0] ?? undefined,
        to: range[1] ?? undefined,
        limit: PAGE,
        offset: (page - 1) * PAGE
      })
        .then((r) => {
          setData(r)
          setLoaded(true)
        })
        .catch(showError)
    }, typing ? 200 : 0)
    return () => clearTimeout(h)
  }, [q, range, page, tick])

  return (
    <>
      <PageHeader title={t('receipts.title')}>
        {isAdmin && <Button variant="default" leftSection={<FolderOpen size={16} />} onClick={() => call('receipts:openFolder').catch(showError)}>
          {t('receipts.openFolder')}
        </Button>}
      </PageHeader>
      <Card withBorder className="fill fits">
        <Group mb="md" align="flex-end">
          <TextInput
            style={{ flex: '1 1 220px' }}
            leftSection={<Search size={16} />}
            placeholder={t('receipts.searchPlaceholder')}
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
        </Group>
        <TableBox>
          <Table highlightOnHover verticalSpacing={8} className="receipts">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('invoice.patient')}</Table.Th>
                <Table.Th w={130}>{t('receipts.number')}</Table.Th>
                <Table.Th w={140}>{t('common.date')}</Table.Th>
                <Table.Th w={140}>{t('receipts.paid')}</Table.Th>
                <Table.Th w={90}>{t('common.language')}</Table.Th>
                <Table.Th w={60} />
                <Table.Th w={260} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.rows.map((r) => (
                <Table.Tr key={r.id} style={{ opacity: r.invoice_status === 'void' ? 0.5 : 1 }}>
                  <Table.Td>
                    <UnstyledButton disabled={!can('patients')} onClick={() => nav(`/patients/${r.patient_id}`)}>
                      <Person name={r.patient_name} sub={r.patient_phone && <span className="ltr">{r.patient_phone}</span>} />
                    </UnstyledButton>
                  </Table.Td>
                  <Table.Td className="num">
                    <DocNo n={r.receipt_no} />{' '}
                    {r.invoice_status === 'void' && (
                      <Badge size="xs" color="gray">
                        {t('invoice.voided')}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td className="num"><span>{short(r.created_at).split(/ (.+)/).filter(Boolean).map((x, i) => <Fragment key={x}>{i > 0 && ' '}<span style={{ whiteSpace: 'nowrap' }}>{x}</span></Fragment>)}</span></Table.Td>
                  <Table.Td className="num">
                    {r.amount != null ? (
                      <>
                        <Text size="sm" fw={500} c="teal.7">
                          {money(r.amount, r.currency)}
                        </Text>
                        {r.method && (
                          <Text size="xs" c="dimmed">
                            {t(`invoice.methods.${r.method}`)}
                          </Text>
                        )}
                      </>
                    ) : (
                      <Text size="sm" c="dimmed">—</Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Badge size="sm" variant="light" color="gray">
                      {r.lang === 'ar' ? 'العربية' : 'English'}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    {r.emailed_at ? (
                      <Tooltip label={`${t('invoice.emailed')} ${short(r.emailed_at)}`}>
                        <Mail size={16} color="var(--mantine-color-dimmed)" />
                      </Tooltip>
                    ) : r.email_error ? (
                      <Tooltip label={reasonText(r.email_error)} multiline w={300}>
                        <Badge size="xs" variant="light" color="red">
                          {t('receipts.emailFailed')}
                        </Badge>
                      </Tooltip>
                    ) : null}
                  </Table.Td>
                  <Table.Td>
                    <ReceiptActions receipt={r} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {!loaded && <ListSkeleton />}
          {loaded && data.rows.length === 0 && (
            <Empty icon={<IconPaper size={34} strokeWidth={1.4} />} text={t('common.none')} />
          )}
        </TableBox>
        {data.total > PAGE && (
          <Group justify="center" py="md" className="pages">
            <Pagination total={Math.ceil(data.total / PAGE)} value={page} onChange={setPage} />
          </Group>
        )}
      </Card>
    </>
  )
}
