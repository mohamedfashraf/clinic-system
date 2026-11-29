import { useSession } from '../session'
import { ListSkeleton, PageLoader } from '../components/Loading'
import { useLiveTick } from '../live'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Badge, Button, Card, Group, Pagination, Table, Text, TextInput, SegmentedControl, ActionIcon, Tooltip } from '@mantine/core'
import { Users as IconPeople, Plus as IconPlus, Search as IconSearch, MessageCircle as IconWhatsapp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Person } from '../components/Person'
import type { PatientListRow } from '@shared/types'
import { call, showError } from '../api'
import { money } from '../format'
import { PageHeader } from '../components/common'
import { Empty } from '../components/Empty'
import PatientForm from '../components/PatientForm'

const PAGE = 30

export default function Patients(): JSX.Element {
  const { t, i18n } = useTranslation()
  const { settings } = useSession()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [params] = useSearchParams()
  // "Owes money" view: only patients with a remaining balance, biggest first.
  const [owing, setOwing] = useState(params.get('owing') === '1')
  const [data, setData] = useState<{ rows: PatientListRow[]; total: number; totalOwed?: number }>({ rows: [], total: 0 })
  const [loaded, setLoaded] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const tick = useLiveTick()

  useEffect(() => {
    const h = setTimeout(() => {
      call<{ rows: PatientListRow[]; total: number; totalOwed: number }>('patients:search', { q, owingOnly: owing, limit: PAGE, offset: (page - 1) * PAGE })
        .then((r) => {
          setData(r)
          setLoaded(true)
        })
        .catch(showError)
    }, 200)
    return () => clearTimeout(h)
  }, [q, page, owing, tick])

  return (
    <>
      <PageHeader title={t('patients.title')}>
        <Button leftSection={<IconPlus size={18} />} onClick={() => setFormOpen(true)}>
          {t('patients.add')}
        </Button>
      </PageHeader>
      <Group mb="sm" justify="space-between">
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
            {t('patients.totalOwed')}: <span className="num">{money(data.totalOwed ?? 0)}</span> · {data.total} {t('patients.title')}
          </Text>
        )}
      </Group>
      <Card withBorder className="fill">
        <TextInput
          mb="md"
          leftSection={<IconSearch size={16} />}
          placeholder={`${t('common.search')}: ${t('common.name')} / ${t('common.phone')} / ${t('patients.fileNo')}`}
          value={q}
          onChange={(e) => {
            setQ(e.currentTarget.value)
            setPage(1)
          }}
          autoFocus
        />
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={90}>{t('patients.fileNo')}</Table.Th>
              <Table.Th>{t('patients.fullName')}</Table.Th>
              <Table.Th>{t('patients.phone')}</Table.Th>
              <Table.Th>{t('patients.lastVisit')}</Table.Th>
              <Table.Th>{t('patients.balance')}</Table.Th>
              {owing && <Table.Th w={60} />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.rows.map((p) => (
              <Table.Tr key={p.id} className="clickable-row" onClick={() => nav(`/patients/${p.id}`)}>
                <Table.Td className="num">{p.file_no}</Table.Td>
                <Table.Td><Person name={p.full_name} /></Table.Td>
                <Table.Td className="ltr num">{p.phone}</Table.Td>
                <Table.Td className="num">{p.last_visit ?? '—'}</Table.Td>
                <Table.Td>
                  {p.balance > 0 ? (
                    <Badge color="red" variant="light" className="num">
                      {money(p.balance)}
                    </Badge>
                  ) : (
                    <Text size="sm" c="dimmed">—</Text>
                  )}
                </Table.Td>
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
                                amount: money(p.balance),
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
