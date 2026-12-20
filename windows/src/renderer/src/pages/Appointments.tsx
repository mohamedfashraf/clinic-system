import { FormSave } from '../components/SaveBar'
import { useKept } from '../kept'
import { pulse } from '../pulse'
import { ListSkeleton } from '../components/Loading'
import { useLiveTick } from '../live'
import { L } from '../components/FieldLabel'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ActionIcon, Badge, Button, Card, Group, Menu, Modal, NumberInput, SegmentedControl, Stack, Table, Text, TextInput, Textarea, Tooltip } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { CalendarDays as IconCal, MessageCircle as IconBrandWhatsapp, ChevronLeft as IconChevronLeft, ChevronRight as IconChevronRight, Ellipsis as IconDots, Plus as IconPlus, Trash2 as IconTrash, Pencil as IconEdit } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Person } from '../components/Person'
import type { Appointment } from '@shared/types'
import { call, showError } from '../api'
import { TableBox } from '../components/TableBox'
import { addDays, clock, parseYmd, timeOf, today, ymd } from '../format'
import { TimePick } from '../components/TimePick'
import { useSession } from '../session'
import { PageHeader, PatientPicker, confirmAction } from '../components/common'
import { Empty } from '../components/Empty'

const STATUS_COLOR: Record<string, string> = { scheduled: 'dark', arrived: 'orange', done: 'teal', cancelled: 'gray', no_show: 'red' }

interface FormState {
  id?: number
  patient_id: number | null
  date: string
  time: string
  duration_min: number
  type: string
  notes: string
  status: Appointment['status']
}

export default function Appointments(): JSX.Element {
  const { t, i18n } = useTranslation()
  const nav = useNavigate()
  const { can } = useSession()
  const [params] = useSearchParams()
  const { settings } = useSession()
  const [day, setDay] = useState(today())
  const [view, setView] = useState<'day' | 'week'>('day')
  const [rows, setRows] = useState<Appointment[]>([])
  const [loaded, setLoaded] = useState(false)
  const [openForm, setForm] = useState<FormState | null>(null)
  const form = useKept(openForm)
  const tick = useLiveTick()

  const load = useCallback(() => {
    const to = view === 'day' ? day : addDays(day, 6)
    call<Appointment[]>('appointments:list', { from: day, to }).then((r) => {
        setRows(r)
        setLoaded(true)
      })
      .catch(showError)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, view, tick])
  useEffect(load, [load])

  const blank = (patientId: number | null = null): FormState => ({ patient_id: patientId, date: day, time: '10:00', duration_min: 30, type: '', notes: '', status: 'scheduled' })

  useEffect(() => {
    const p = params.get('patient')
    if (p) setForm(blank(Number(p)))
    else if (params.get('new')) setForm(blank())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const save = async (): Promise<void> => {
    if (!openForm || !form?.patient_id) return
    try {
      await call('appointments:save', {
        id: form.id,
        patient_id: form.patient_id,
        start_at: `${form.date} ${form.time}`,
        duration_min: form.duration_min,
        type: form.type,
        notes: form.notes,
        status: form.status
      })
      if (form.id) pulse(`appt-${form.id}`)
      setForm(null)
      load()
    } catch (e) {
      showError(e)
    }
  }

  const setStatus = (a: Appointment, status: Appointment['status']): void => {
    call('appointments:save', { ...a, status }).then(load).catch(showError)
  }

  const remind = (a: Appointment): void => {
    if (!a.patient_phone) return
    call('app:whatsapp', {
      phone: a.patient_phone,
      text: t('appointments.reminderText', {
        name: a.patient_name,
        clinic: (i18n.language === 'ar' && settings?.clinicNameAr) || settings?.clinicName,
        date: a.start_at.slice(0, 10),
        time: timeOf(a.start_at)
      })
    }).catch(showError)
  }

  const dayLabel = parseYmd(day)!.toLocaleDateString(i18n.language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const isRtl = i18n.language === 'ar'

  return (
    <>
      <PageHeader title={t('appointments.title')}>
        <Button leftSection={<IconPlus size={18} />} onClick={() => setForm(blank())}>
          {t('appointments.add')}
        </Button>
      </PageHeader>
      <Card withBorder className="fill fits">
        <Group justify="space-between" mb="md">
          <Group gap="xs">
            <ActionIcon variant="default" onClick={() => setDay(addDays(day, view === 'day' ? -1 : -7))}>
              {isRtl ? <IconChevronRight size={18} /> : <IconChevronLeft size={18} />}
            </ActionIcon>
            <Button variant={day === today() ? 'filled' : 'default'} onClick={() => setDay(today())}>
              {t('appointments.today')}
            </Button>
            <ActionIcon variant="default" onClick={() => setDay(addDays(day, view === 'day' ? 1 : 7))}>
              {isRtl ? <IconChevronLeft size={18} /> : <IconChevronRight size={18} />}
            </ActionIcon>
            <DateInput value={parseYmd(day)} onChange={(d) => d && setDay(ymd(d as Date)!)} valueFormat="YYYY-MM-DD" w={140} />
            <Text fw={600}>{dayLabel}</Text>
          </Group>
          <SegmentedControl value={view} onChange={(v) => setView(v as 'day' | 'week')} data={[{ value: 'day', label: t('appointments.day') }, { value: 'week', label: t('appointments.week') }]} />
        </Group>
        <TableBox>
          <Table highlightOnHover>
            <Table.Tbody>
              {rows.map((a) => (
                <Table.Tr key={a.id} data-pulse={`appt-${a.id}`} style={{ opacity: a.status === 'cancelled' ? 0.5 : 1 }}>
                  <Table.Td w={view === 'week' ? 170 : 96} className="num" fw={600}>
                    {view === 'week' ? clock(a.start_at) : timeOf(a.start_at)}
                  </Table.Td>
                  <Table.Td className={can('patients') ? 'clickable-row' : undefined} onClick={() => can('patients') && nav(`/patients/${a.patient_id}`)}>
                    <Person name={a.patient_name} sub={a.patient_phone && <span className="ltr">{a.patient_phone}</span>} />
                  </Table.Td>
                  <Table.Td>{a.type}</Table.Td>
                  <Table.Td c="dimmed" className="num" style={{ whiteSpace: 'nowrap' }}>{t('appointments.mins', { n: a.duration_min })}</Table.Td>
                  <Table.Td c="dimmed">{a.notes}</Table.Td>
                  <Table.Td>
                    <Menu>
                      <Menu.Target>
                        <Badge color={STATUS_COLOR[a.status]} variant="light" style={{ cursor: 'pointer' }}>
                          {t(`appointments.status.${a.status}`)}
                        </Badge>
                      </Menu.Target>
                      <Menu.Dropdown>
                        {(['scheduled', 'arrived', 'done', 'no_show', 'cancelled'] as const).map((s) => (
                          <Menu.Item key={s} onClick={() => setStatus(a, s)}>{t(`appointments.status.${s}`)}</Menu.Item>
                        ))}
                      </Menu.Dropdown>
                    </Menu>
                  </Table.Td>
                  <Table.Td w={120}>
                    <Group gap={4} wrap="nowrap">
                      {a.patient_phone && (
                        <Tooltip label={t('appointments.reminder')}>
                          <ActionIcon variant="default" aria-label={t('appointments.reminder')} onClick={() => remind(a)}>
                            <IconBrandWhatsapp size={16} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                      {can('sale') && <Tooltip label={t('nav.newSale')}><ActionIcon variant="default" aria-label={t('nav.newSale')} onClick={() => nav(`/new?patient=${a.patient_id}`)}>
                        <IconPlus size={16} />
                      </ActionIcon></Tooltip>}
                      <Menu>
                        <Menu.Target>
                          <ActionIcon variant="subtle" aria-label={t('nav.more')}><IconDots size={16} /></ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item
                            leftSection={<IconEdit size={14} />}
                            onClick={() => setForm({ id: a.id, patient_id: a.patient_id, date: a.start_at.slice(0, 10), time: a.start_at.slice(11, 16), duration_min: a.duration_min, type: a.type ?? '', notes: a.notes ?? '', status: a.status })}
                          >
                            {t('common.edit')}
                          </Menu.Item>
                          <Menu.Item
                            color="red"
                            leftSection={<IconTrash size={14} />}
                            onClick={async () => {
                              if (await confirmAction({ title: t('common.delete'), message: `${a.patient_name} — ${clock(a.start_at)}`, danger: true })) {
                                call('appointments:delete', a.id).then(load).catch(showError)
                              }
                            }}
                          >
                            {t('common.delete')}
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {!loaded && <ListSkeleton rows={4} />}
          {loaded && rows.length === 0 && (
            <Empty icon={<IconCal size={34} strokeWidth={1.4} />} text={t(view === 'day' ? 'appointments.noneDay' : 'appointments.noneWeek')}>
              <Button size="xs" variant="light" leftSection={<IconPlus size={16} />} onClick={() => setForm(blank())}>{t('appointments.add')}</Button>
            </Empty>
          )}
        </TableBox>
      </Card>

      <Modal opened={!!openForm} onClose={() => setForm(null)} title={form?.id ? t('appointments.edit') : t('appointments.add')}>
        {form && (
          <form onSubmit={(e) => { e.preventDefault(); void save() }}>
            <Stack>
              <PatientPicker label={<L k="invoice.patient" />} value={form.patient_id} onChange={(id) => setForm({ ...form, patient_id: id })} autoFocus={!form.patient_id} />
              <Group grow>
                <DateInput label={<L k="common.date" />} value={parseYmd(form.date)} onChange={(d) => d && setForm({ ...form, date: ymd(d as Date)! })} valueFormat="YYYY-MM-DD" />
                <NumberInput label={<L k="appointments.duration" />} value={form.duration_min} onChange={(v) => setForm({ ...form, duration_min: Number(v) || 30 })} min={5} step={15} />
              </Group>
              <TimePick label={<L k="appointments.time" />} value={form.time} onChange={(time) => setForm({ ...form, time })} />
              <TextInput label={<L k="appointments.type" />} value={form.type} onChange={(e) => setForm({ ...form, type: e.currentTarget.value })} />
              <Textarea label={<L k="common.notes" />} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.currentTarget.value })} autosize minRows={2} />
              <FormSave onCancel={() => setForm(null)} disabled={!form.patient_id} />
            </Stack>
          </form>
        )}
      </Modal>
    </>
  )
}
