import { useKept } from '../kept'
import { Amount } from '../components/Amount'
import { PatientSkeleton } from '../components/Loading'
import { useLiveTick } from '../live'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Image,
  Modal,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  UnstyledButton,
  Text,
  Title,
  Skeleton
} from '@mantine/core'
import { Lock as IconLock, CalendarDays as IconCal, Package as IconPack, FileText as IconDoc, TriangleAlert as IconAlertTriangle, MessageCircle as IconBrandWhatsapp, Pencil as IconEdit, ImagePlus as IconPhoto, Plus as IconPlus, Trash2 as IconTrash } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DocNo } from '../components/DocNo'
import type { Photo, PatientProfile as Profile } from '@shared/types'
import { call, showError } from '../api'
import { age, clock, money, qty, fileNo, patientLine } from '../format'
import { useSession } from '../session'
import PatientForm from '../components/PatientForm'
import InvoiceDrawer from '../components/InvoiceDrawer'
import { confirmAction } from '../components/common'
import { Empty } from '../components/Empty'

function PhotoThumb({ photo, onOpen, onDelete }: { photo: Photo; onOpen: (src: string) => void; onDelete?: () => void }): JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    call<string>('photos:get', photo.id).then(setSrc).catch(() => {})
  }, [photo.id])
  return (
    <Card withBorder padding={4}>
      <Card.Section>
        {src ? <Image src={src} h={150} fit="cover" style={{ cursor: 'zoom-in' }} onClick={() => onOpen(src)} /> : <Skeleton height={150} radius={0} />}
      </Card.Section>
      <Group justify="space-between" mt={4} wrap="nowrap">
        <Text size="xs" lineClamp={1}>
          {photo.taken_at} {photo.caption && `· ${photo.caption}`}
        </Text>
        {onDelete && (
          <ActionIcon size="sm" variant="subtle" color="red" onClick={onDelete}>
            <IconTrash size={14} />
          </ActionIcon>
        )}
      </Group>
    </Card>
  )
}

function PhotosTab({ profile, reload }: { profile: Profile; reload: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [kind, setKind] = useState<'before' | 'after' | 'other'>('before')
  const [big, setBig] = useState<string | null>(null)
  const shownBig = useKept(big)
  const add = async (): Promise<void> => {
    try {
      await call('photos:add', { patientId: profile.patient.id, kind })
      reload()
    } catch (e) {
      showError(e)
    }
  }
  const groups: ('before' | 'after' | 'other')[] = ['before', 'after', 'other']
  return (
    <Stack className="fill">
      <Group>
        <SegmentedControl
          value={kind}
          onChange={(v) => setKind(v as typeof kind)}
          data={groups.map((g) => ({ value: g, label: t(`photos.${g}`) }))}
        />
        <Button leftSection={<IconPhoto size={16} />} onClick={() => void add()}>
          {t('photos.add')}
        </Button>
        <Group gap={6} c="dimmed">
          <IconLock size={14} />
          <Text size="xs">{t('photos.encrypted')}</Text>
        </Group>
      </Group>
      <SimpleGrid cols={2} className="fill" style={{ gridAutoRows: '1fr' }}>
        {(['before', 'after'] as const).map((g) => (
          <Card key={g} withBorder>
            <Text fw={600} mb="xs">{t(`photos.${g}`)}</Text>
            {profile.photos.every((x) => x.kind !== g) && <Empty icon={<IconPhoto size={34} strokeWidth={1.4} />} text={t('photos.none')} />}
            <SimpleGrid cols={2}>
              {profile.photos
                .filter((p) => p.kind === g)
                .map((p) => (
                  <PhotoThumb
                    key={p.id}
                    photo={p}
                    onOpen={setBig}
                    onDelete={
                      isAdmin
                        ? async () => {
                            if (await confirmAction({ title: t('common.delete'), message: t('common.delete') + '?', danger: true })) {
                              await call('photos:delete', p.id).catch(showError)
                              reload()
                            }
                          }
                        : undefined
                    }
                  />
                ))}
            </SimpleGrid>
          </Card>
        ))}
      </SimpleGrid>
      {profile.photos.some((p) => p.kind === 'other') && (
        <SimpleGrid cols={4}>
          {profile.photos.filter((p) => p.kind === 'other').map((p) => (
            <PhotoThumb key={p.id} photo={p} onOpen={setBig} />
          ))}
        </SimpleGrid>
      )}
      <Modal opened={!!big} onClose={() => setBig(null)} size="80%" withCloseButton={false} centered>
        {shownBig && <Image src={shownBig} fit="contain" mah="80vh" />}
      </Modal>
    </Stack>
  )
}

export default function PatientProfile(): JSX.Element {
  const { t } = useTranslation()
  const { id } = useParams()
  const nav = useNavigate()
  const { isAdmin, can } = useSession()
  const seeMoney = can('invoices')
  const [p, setP] = useState<Profile | null>(null)
  const [edit, setEdit] = useState(false)
  const [invoiceId, setInvoiceId] = useState<number | null>(null)
  const tick = useLiveTick()

  const load = useCallback(() => {
    call<Profile>('patients:profile', Number(id)).then(setP).catch(showError)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tick])
  useEffect(load, [load])

  // Going from one patient straight to another never shows the first one's data under the second.
  if (!p || p.patient.id !== Number(id)) return <PatientSkeleton />
  const pt = p.patient
  const a = age(pt.birth_date)

  const info: [string, string | null | undefined][] = [
    [t('patients.fileNo'), fileNo(pt.file_no)],
    [t('patients.phone'), pt.phone],
    [t('patients.altPhone'), pt.alt_phone],
    [t('patients.gender'), pt.gender ? t(`patients.${pt.gender}`) : null],
    [t('patients.birthDate'), pt.birth_date ? `${pt.birth_date}${a !== null ? ` (${a})` : ''}` : null],
    [t('patients.nationalId'), pt.national_id],
    [t('patients.address'), pt.address],
    [t('patients.howHeard'), pt.how_heard ? t(`patients.referral.${pt.how_heard}`) : null],
    [t('patients.medicalNotes'), pt.medical_notes]
  ]

  return (
    <Stack className="fill fits dash-page">
      <Card withBorder>
        <Group justify="space-between" align="flex-start">
          <div>
            <Title order={2}>{pt.full_name}</Title>
            <Group gap="xs" mt={4}>
              <Text className="ltr num" size="sm" c="dimmed">{patientLine(pt)}</Text>
              {a !== null && <Text size="sm" c="dimmed">· {t('patients.age')} {a}</Text>}
            </Group>
            {pt.allergies && (
              <Badge mt="xs" color="red" size="lg" variant="light" leftSection={<IconAlertTriangle size={14} />}>
                {t('patients.allergies')}: {pt.allergies}
              </Badge>
            )}
          </div>
          <Group>
            {seeMoney && <><Stack gap={0} align="center">
              <Text size="xs" c="dimmed">{t('patients.balance')}</Text>
              <Text fw={600} c={p.balance.length > 0 ? 'red' : 'teal'}><Amount a={p.balance} /></Text>
            </Stack>
            <Stack gap={0} align="center" mx="md">
              <Text size="xs" c="dimmed">{t('patients.totalSpent')}</Text>
              <Text fw={600}><Amount a={p.totalSpent} /></Text>
            </Stack></>}
            {pt.phone && (
              <Button
                variant="default"
                leftSection={<IconBrandWhatsapp size={18} />}
                onClick={() => call('app:whatsapp', { phone: pt.phone, text: '' }).catch(showError)}
              >
                {t('patients.whatsapp')}
              </Button>
            )}
            <Button variant="default" leftSection={<IconEdit size={18} />} onClick={() => setEdit(true)}>
              {t('common.edit')}
            </Button>
            {can('sale') && <Button leftSection={<IconPlus size={18} />} onClick={() => nav(`/new?patient=${pt.id}`)}>
              {t('patients.newVisit')}
            </Button>}
          </Group>
        </Group>
      </Card>

      <Tabs className="fill" defaultValue={seeMoney ? 'visits' : 'info'} keepMounted={false}>
        <Tabs.List>
          {seeMoney && <Tabs.Tab value="visits">{t('patients.visits')} ({p.invoices.length})</Tabs.Tab>}
          <Tabs.Tab value="products">{t('patients.productsUsed')} ({p.productsUsed.length})</Tabs.Tab>
          <Tabs.Tab value="photos">{t('patients.photos')} ({p.photos.length})</Tabs.Tab>
          {can('appointments') && <Tabs.Tab value="appointments">{t('patients.appointments')} ({p.appointments.length})</Tabs.Tab>}
          <Tabs.Tab value="info">{t('patients.info')}</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="visits" pt="md">
          <Card withBorder className="fill">
            {p.invoices.length === 0 ? (
              <Empty icon={<IconDoc size={34} strokeWidth={1.4} />} text={t('common.none')}>
                {can('sale') && <Button size="xs" variant="light" leftSection={<IconPlus size={16} />} onClick={() => nav(`/new?patient=${pt.id}`)}>
                  {t('patients.newVisit')}
                </Button>}
              </Empty>
            ) : (
              <Table highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('common.date')}</Table.Th>
                    <Table.Th>{t('invoice.number')}</Table.Th>
                    <Table.Th>{t('invoice.areaTreated')}</Table.Th>
                    <Table.Th>{t('invoice.total')}</Table.Th>
                    <Table.Th>{t('invoice.paid')}</Table.Th>
                    <Table.Th>{t('invoice.remaining')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {p.invoices.map((i) => (
                    <Table.Tr key={i.id} className="clickable-row" onClick={() => setInvoiceId(i.id)} style={{ opacity: i.status === 'void' ? 0.5 : 1 }}>
                      <Table.Td className="num">{i.date}</Table.Td>
                      <Table.Td><DocNo n={i.number} /> {i.status === 'void' && <Badge color="gray" size="xs">{t('invoice.voided')}</Badge>}</Table.Td>
                      <Table.Td>{i.area_treated}</Table.Td>
                      <Table.Td className="num">{money(i.total, i.currency)}</Table.Td>
                      <Table.Td className="num">{money(i.paid, i.currency)}</Table.Td>
                      <Table.Td className="num" c={i.remaining > 0 ? 'red' : undefined}>{money(i.remaining, i.currency)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value="products" pt="md">
          <Card withBorder className="fill">
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('common.date')}</Table.Th>
                  <Table.Th>{t('invoice.description')}</Table.Th>
                  <Table.Th>{t('common.qty')}</Table.Th>
                  <Table.Th>{t('invoice.lot')}</Table.Th>
                  <Table.Th>{t('invoice.invoice')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {p.productsUsed.map((u) => (
                  <Table.Tr key={u.id}>
                    <Table.Td className="num">{u.date}</Table.Td>
                    <Table.Td>{u.description}</Table.Td>
                    <Table.Td className="num">{qty(u.qty)} {u.unit}</Table.Td>
                    <Table.Td className="ltr">{u.lot_number ?? '—'}</Table.Td>
                    <Table.Td>
                      <UnstyledButton disabled={!seeMoney} onClick={() => setInvoiceId(u.invoice_id)}><DocNo n={u.invoice_number} /></UnstyledButton>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            {p.productsUsed.length === 0 && <Empty icon={<IconPack size={34} strokeWidth={1.4} />} text={t('common.none')} />}
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value="photos" pt="md">
          <PhotosTab profile={p} reload={load} />
        </Tabs.Panel>

        <Tabs.Panel value="appointments" pt="md">
          <Card withBorder className="fill">
            <Group justify="flex-end" mb="sm">
              <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => nav(`/appointments?patient=${pt.id}`)}>
                {t('appointments.add')}
              </Button>
            </Group>
            <Table>
              <Table.Tbody>
                {p.appointments.map((ap) => (
                  <Table.Tr key={ap.id}>
                    <Table.Td className="num">{clock(ap.start_at)}</Table.Td>
                    <Table.Td>{ap.type}</Table.Td>
                    <Table.Td><Badge variant="light">{t(`appointments.status.${ap.status}`)}</Badge></Table.Td>
                    <Table.Td>{ap.notes}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            {p.appointments.length === 0 && <Empty icon={<IconCal size={34} strokeWidth={1.4} />} text={t('common.none')} />}
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value="info" pt="md">
          <Card withBorder className="fill">
            <Table variant="vertical" verticalSpacing={10}>
              <Table.Tbody>
                {info.map(([k, v]) => (
                  <Table.Tr key={k}>
                    <Table.Th w={220}>{k}</Table.Th>
                    <Table.Td style={{ whiteSpace: 'pre-wrap' }}>{v || '—'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            {isAdmin && p.invoices.length === 0 && (
              <Group justify="flex-end" py="sm" className="pages">
                <Button
                  color="red"
                  variant="subtle"
                  leftSection={<IconTrash size={16} />}
                  onClick={async () => {
                    if (await confirmAction({ title: t('common.delete'), message: t('patients.deleteConfirm'), danger: true })) {
                      try {
                        await call('patients:delete', pt.id)
                        nav('/patients')
                      } catch (e) {
                        showError(e)
                      }
                    }
                  }}
                >
                  {t('common.delete')}
                </Button>
              </Group>
            )}
          </Card>
        </Tabs.Panel>
      </Tabs>

      <PatientForm opened={edit} onClose={() => setEdit(false)} patient={pt} onSaved={load} />
      <InvoiceDrawer invoiceId={invoiceId} onClose={() => setInvoiceId(null)} onChanged={load} />
    </Stack>
  )
}
