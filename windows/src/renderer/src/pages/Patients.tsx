import { useSession } from '../session'
import { ListSkeleton } from '../components/Loading'
import { useLiveTick } from '../live'
import { useEffect, useState, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Badge, Button, Card, Group, Pagination, Table, Text, TextInput, SegmentedControl, ActionIcon, Tooltip } from '@mantine/core'
import { Users as IconPeople, Plus as IconPlus, Search as IconSearch, MessageCircle as IconWhatsapp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { IS_IOS } from '../components/AppFooter'
import { Person } from '../components/Person'
import type { Amounts, PatientListRow } from '@shared/types'
import { call, showError } from '../api'
import { TableBox } from '../components/TableBox'
import { amountsText, fileNo } from '../format'
import { Amount } from '../components/Amount'
import { PageHeader } from '../components/common'
import { Empty } from '../components/Empty'
import PatientForm from '../components/PatientForm'

const PAGE = 30

export default function Patients(): JSX.Element {
  const { t, i18n } = useTranslation()
  const { settings, can } = useSession()
  const money = can('invoices')
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [params] = useSearchParams()
  // "Owes money" view: only patients with a remaining balance, biggest first.
  const [owing, setOwing] = useState(params.get('owing') === '1' && can('invoices'))
  const [data, setData] = useState<{ rows: PatientListRow[]; total: number; totalOwed?: Amounts }>({ rows: [], total: 0 })
  const [loaded, setLoaded] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const tick = useLiveTick()

  // Typing in the search waits a moment (no search on every key); opening the page or changing anything else loads at once.
  const lastQ = useRef(q)
  useEffect(() => {
    const typing = q !== lastQ.current
    lastQ.current = q
    const h = setTimeout(() => {
      call<{ rows: PatientListRow[]; total: number; totalOwed: Amounts }>('patients:search', { q, owingOnly: owing, limit: PAGE, offset: (page - 1) * PAGE })
        .then((r) => {
          setData(r)
          setLoaded(true)
        })
        .catch(showError)
    }, typing ? 200 : 0)
    return () => clearTimeout(h)
  }, [q, page, owing, tick])

  return (
    <>
      <PageHeader title={t('patients.title')}>
        <Button leftSection={<IconPlus size={18} />} onClick={() => setFormOpen(true)}>
          {t('patients.add')}
        </Button>
      </PageHeader>
      {money && <Group mb="sm" justify="space-between">
        <SegmentedControl
          value={owing ? 'owing' : 'all'}
          onChange={(v) => {
            setOwing(v === 'owing')
            setPage(1)
          }}
          data={[
            { value: 'all', label: t('patients.allPatients') },
            { value: 'owing', label: t('patients.owing') }
          ]}
        />
        {owing && loaded && (
          <Text fw={600} c="red.7">
            {t('patients.totalOwed')}: <Amount a={data.totalOwed ?? []} /> · {data.total} {t('patients.title')}
          </Text>
        )}
      </Group>}
      <Card withBorder className="fill fits">
        <TextInput
          mb="md"
          leftSection={<IconSearch size={16} />}
          placeholder={`${t('common.search')}: ${t('common.name')} / ${t('common.phone')} / ${t('patients.fileNo')}`}
          value={q}
          onChange={(e) => {
            setQ(e.currentTarget.value)
            setPage(1)
          }}
          autoFocus={!IS_IOS}
        />
        <TableBox>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('patients.fullName')}</Table.Th>
                <Table.Th>{t('patients.phone')}</Table.Th>
                <Table.Th>{t('patients.lastVisit')}</Table.Th>
                {money && <Table.Th>{t('patients.balance')}</Table.Th>}
                {owing && <Table.Th w={60} />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.rows.map((p) => (
                <Table.Tr key={p.id} className="clickable-row" onClick={() => nav(`/patients/${p.id}`)}>
                  <Table.Td><Person name={p.full_name} sub={<span className="ltr num">{fileNo(p.file_no)}</span>} /></Table.Td>
                  <Table.Td className="ltr num">{p.phone}</Table.Td>
                  <Table.Td className="num">{p.last_visit ?? '—'}</Table.Td>
                  {money && <Table.Td>
                    {p.balance.length > 0 ? (
                      <Badge color="red" variant="light" className="num">
                        <Amount a={p.balance} />
                      </Badge>
                    ) : (
                      <Text size="sm" c="dimmed">—</Text>
                    )}
                  </Table.Td>}
                  {owing && (
                    <Table.Td onClick={(e) => e.stopPropagation()}>
                      {p.phone && (
                        <Tooltip label={t('patients.sendReminder')}>
                          <ActionIcon
                            variant="default"
                            onClick={() =>
                              call('app:whatsapp', {
                                phone: p.phone,
                                text: t('patients.balanceReminder', {
                                  name: p.full_name,
                                  amount: amountsText(p.balance),
                                  clinic: (i18n.language === 'ar' && settings?.clinicNameAr) || settings?.clinicName || ''
                                })
                              }).catch(showError)
                            }
                          >
                            <IconWhatsapp size={16} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {!loaded && <ListSkeleton />}
          {loaded && data.rows.length === 0 && (
            <Empty icon={<IconPeople size={34} strokeWidth={1.4} />} text={t('common.none')}>
              {!q && !owing && <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => setFormOpen(true)}>{t('patients.add')}</Button>}
            </Empty>
          )}
        </TableBox>
        {data.total > PAGE && (
          <Group justify="center" py="md" className="pages">
            <Pagination total={Math.ceil(data.total / PAGE)} value={page} onChange={setPage} />
          </Group>
        )}
      </Card>
      <PatientForm opened={formOpen} onClose={() => setFormOpen(false)} onSaved={(id) => nav(`/patients/${id}`)} />
    </>
  )
}
