import { ListSkeleton, PageLoader } from '../components/Loading'
import { useLiveTick } from '../live'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, Group, Pagination, Table, Text, TextInput } from '@mantine/core'
import { Plus as IconPlus, Search as IconSearch } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PatientListRow } from '@shared/types'
import { call, showError } from '../api'
import { money } from '../format'
import { PageHeader } from '../components/common'
import PatientForm from '../components/PatientForm'

const PAGE = 30

export default function Patients(): JSX.Element {
  const { t } = useTranslation()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<{ rows: PatientListRow[]; total: number }>({ rows: [], total: 0 })
  const [loaded, setLoaded] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const tick = useLiveTick()

  useEffect(() => {
    const h = setTimeout(() => {
      call<{ rows: PatientListRow[]; total: number }>('patients:search', { q, limit: PAGE, offset: (page - 1) * PAGE })
        .then((r) => {
          setData(r)
          setLoaded(true)
        })
        .catch(showError)
    }, 200)
    return () => clearTimeout(h)
  }, [q, page, tick])

  return (
    <>
      <PageHeader title={t('patients.title')}>
        <Button leftSection={<IconPlus size={18} />} onClick={() => setFormOpen(true)}>
          {t('patients.add')}
        </Button>
      </PageHeader>
      <Card withBorder>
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
        <Table highlightOnHover striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={90}>{t('patients.fileNo')}</Table.Th>
              <Table.Th>{t('patients.fullName')}</Table.Th>
              <Table.Th>{t('patients.phone')}</Table.Th>
              <Table.Th>{t('patients.lastVisit')}</Table.Th>
              <Table.Th>{t('patients.balance')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.rows.map((p) => (
              <Table.Tr key={p.id} className="clickable-row" onClick={() => nav(`/patients/${p.id}`)}>
                <Table.Td className="num">{p.file_no}</Table.Td>
                <Table.Td fw={500}>{p.full_name}</Table.Td>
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
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        {!loaded && <ListSkeleton />}
        {loaded && data.rows.length === 0 && (
          <Text c="dimmed" ta="center" py="lg">
            {t('common.none')}
          </Text>
        )}
        {data.total > PAGE && (
          <Group justify="center" mt="md">
            <Pagination total={Math.ceil(data.total / PAGE)} value={page} onChange={setPage} />
          </Group>
        )}
      </Card>
      <PatientForm opened={formOpen} onClose={() => setFormOpen(false)} onSaved={(id) => nav(`/patients/${id}`)} />
    </>
  )
}
