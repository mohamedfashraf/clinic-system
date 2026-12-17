import { useKept } from '../kept'
import { pulse } from '../pulse'
import { ListSkeleton, PageLoader } from '../components/Loading'
import { useLiveTick } from '../live'
import { L } from '../components/FieldLabel'
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ActionIcon, Badge, Button, Card, Group, Modal, NumberInput, Stack, Table, Tabs, Text, TextInput, Tooltip } from '@mantine/core'
import { Box as IconBox, Pencil as IconEdit, PackagePlus as IconPackageImport, Plus as IconPlus, Search as IconSearch, Trash2 as IconTrash, Eye as IconEye, EyeOff as IconEyeOff, Stethoscope as IconStethoscope } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Product, ProductWithStock, Service } from '@shared/types'
import { call, showError, showOk } from '../api'
import { daysUntil, money, qty } from '../format'
import { patientsFor, ProductDrawer, ProductForm, ReceiveForm } from '../components/Product'
import { useSession } from '../session'
import { PageHeader, confirmAction } from '../components/common'
import { Empty } from '../components/Empty'

function ServiceModal({ service: open, onClose }: { service: Partial<Service> | null; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const service = useKept(open)
  const [name, setName] = useState('')
  const [price, setPrice] = useState<number | string>(0)
  useEffect(() => {
    if (open) {
      setName(open.name ?? '')
      setPrice(open.price ?? 0)
    }
  }, [open])
  return (
    <Modal opened={!!open} onClose={onClose} title={service?.id ? t('inventory.editService') : t('inventory.addService')} size="sm">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            await call('services:save', { ...service, name, price: Number(price) || 0 })
            showOk(t('common.saved'))
            onClose()
          } catch (err) {
            showError(err)
          }
        }}
      >
        <Stack>
          <TextInput label={<L k="inventory.serviceName" />} value={name} onChange={(e) => setName(e.currentTarget.value)} required data-autofocus />
          <NumberInput label={<L k="inventory.servicePrice" />} value={price} onChange={setPrice} min={0} thousandSeparator="," hideControls />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={!name.trim()}>{t('common.save')}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

/** Procedures and their default prices, picked on the sale screen. */
function ServicesTab(): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const tick = useLiveTick()
  const [rows, setRows] = useState<Service[]>([])
  const [editing, setEditing] = useState<Partial<Service> | null>(null)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    call<Service[]>('services:list', { includeInactive: true })
      .then((r) => {
        setRows(r)
        setLoaded(true)
      })
      .catch(showError)
  }, [tick])

  const toggle = (s: Service): void => {
    call('services:save', { ...s, active: s.active ? 0 : 1 }).catch(showError)
  }
  const remove = async (s: Service): Promise<void> => {
    if (!(await confirmAction({ title: t('common.delete'), message: t('inventory.deleteServiceConfirm', { name: s.name }), danger: true }))) return
    call('services:delete', s.id).catch(showError)
  }

  return (
    <Card withBorder className="fill">
      <Group justify="space-between" mb="sm" wrap="nowrap">
        <Text size="sm" c="dimmed">{t('inventory.servicesHint')}</Text>
        {isAdmin && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEditing({ name: '', price: 0 })}>
            {t('inventory.addService')}
          </Button>
        )}
      </Group>
      {!loaded ? (
        <ListSkeleton rows={3} />
      ) : rows.length === 0 ? (
        <Empty icon={<IconStethoscope size={34} strokeWidth={1.4} />} text={t('common.none')}>
          {isAdmin && (
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => setEditing({ name: '', price: 0 })}>
              {t('inventory.addService')}
            </Button>
          )}
        </Empty>
      ) : (
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('inventory.serviceName')}</Table.Th>
              <Table.Th w={160}>{t('inventory.servicePrice')}</Table.Th>
              <Table.Th w={110}>{t('common.status')}</Table.Th>
              {isAdmin && <Table.Th w={130} />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((s) => (
              <Table.Tr key={s.id} style={{ opacity: s.active ? 1 : 0.55 }}>
                <Table.Td fw={500}>{s.name}</Table.Td>
                <Table.Td className="num">{money(s.price)}</Table.Td>
                <Table.Td>
                  <Badge size="sm" variant="light" color={s.active ? 'teal' : 'gray'}>
                    {s.active ? t('inventory.serviceShown') : t('inventory.serviceHidden')}
                  </Badge>
                </Table.Td>
                {isAdmin && (
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <Tooltip label={t('common.edit')}>
                        <ActionIcon variant="subtle" onClick={() => setEditing(s)}>
                          <IconEdit size={16} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={s.active ? t('inventory.hideService') : t('inventory.showService')}>
                        <ActionIcon variant="subtle" onClick={() => toggle(s)}>
                          {s.active ? <IconEyeOff size={16} /> : <IconEye size={16} />}
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={t('common.delete')}>
                        <ActionIcon variant="subtle" color="red" onClick={() => void remove(s)}>
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ServiceModal service={editing} onClose={() => setEditing(null)} />
    </Card>
  )
}

export default function Inventory(): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<ProductWithStock[]>([])
  const [q, setQ] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Product | null>(null)
  const [receiving, setReceiving] = useState<ProductWithStock | null>(null)
  const [loaded, setLoaded] = useState(false)
  const tick = useLiveTick()
  const selectedId = params.get('product') ? Number(params.get('product')) : null
  const selected = rows.find((r) => r.id === selectedId) ?? null

  const load = useCallback(() => {
    call<ProductWithStock[]>('products:list', { includeInactive: isAdmin })
      .then((r) => {
        setRows(r)
        setLoaded(true)
      })
      .catch(showError)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, tick])
  useEffect(load, [load])

  const filtered = rows.filter((r) => !q || `${r.name} ${r.brand ?? ''} ${r.barcode ?? ''}`.toLowerCase().includes(q.toLowerCase()))

  return (
    <>
      <PageHeader title={t('inventory.title')}>
        {isAdmin && (
          <Button leftSection={<IconPlus size={18} />} onClick={() => { setEditing(null); setFormOpen(true) }}>
            {t('inventory.addProduct')}
          </Button>
        )}
      </PageHeader>
      {!isAdmin && (
        <Group gap={6} mb="sm" wrap="nowrap" c="dimmed">
          <IconEye size={16} style={{ flexShrink: 0 }} />
          <Text size="sm">{t('inventory.viewOnly')}</Text>
        </Group>
      )}
      <Tabs className="fill" defaultValue={params.get('tab') === 'services' ? 'services' : 'products'}>
        <Tabs.List mb="md">
          <Tabs.Tab value="products">{t('inventory.products')}</Tabs.Tab>
          <Tabs.Tab value="services">{t('inventory.services')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="products">
          <Card withBorder className="fill">
            <TextInput
              mb="md"
              leftSection={<IconSearch size={16} />}
              placeholder={`${t('common.search')} / ${t('inventory.scan')}`}
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
              onKeyDown={(e) => {
                // A USB barcode scanner types the code then Enter.
                if (e.key === 'Enter') {
                  const hit = rows.find((r) => r.barcode && r.barcode === q.trim())
                  if (hit) {
                    setParams({ product: String(hit.id) })
                    setQ('')
                  }
                }
              }}
            />
            <Table highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('inventory.name')}</Table.Th>
                  <Table.Th>{t('inventory.category')}</Table.Th>
                  <Table.Th>{t('inventory.stock')}</Table.Th>
                  <Table.Th>{t('inventory.boxes')}</Table.Th>
                  <Table.Th>{t('inventory.nextExpiry')}</Table.Th>
                  <Table.Th>{t('inventory.unitPrice')}</Table.Th>
                  {isAdmin && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {filtered.map((p) => {
                  const low = p.min_stock_alert > 0 && p.stock <= p.min_stock_alert
                  const exp = p.next_expiry ? daysUntil(p.next_expiry) : null
                  return (
                    <Table.Tr key={p.id} data-pulse={`product-${p.id}`} className="clickable-row" onClick={() => setParams({ product: String(p.id) })} style={{ opacity: p.active ? 1 : 0.5 }}>
                      <Table.Td fw={500}>
                        {p.name} {p.brand && <Text span size="xs" c="dimmed">· {p.brand}</Text>}
                      </Table.Td>
                      <Table.Td>{p.category ? t(`inventory.categories.${p.category}`, p.category) : ''}</Table.Td>
                      <Table.Td>
                        <Badge color={p.stock <= 0 ? 'red' : low ? 'orange' : 'teal'} variant="light" className="num">
                          {qty(p.stock)} {t(`inventory.units.${p.unit}`, p.unit)}
                        </Badge>
                        {p.usual_qty ? <Text size="xs" c="dimmed" mt={2}>{t('inventory.enoughFor', { n: patientsFor(p.usable, p.usual_qty) })}</Text> : null}
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4}>
                          {p.opened_boxes > 0 && <Badge size="sm" variant="light" color="teal">{p.opened_boxes} {t('inventory.opened')}</Badge>}
                          {p.sealed_boxes > 0 && <Badge size="sm" variant="light">{p.sealed_boxes} {t('inventory.sealed')}</Badge>}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        {p.next_expiry ? <Text size="sm" c={exp! < 0 ? 'red' : exp! < 60 ? 'orange' : undefined}>{p.next_expiry}</Text> : '—'}
                      </Table.Td>
                      <Table.Td className="num">{money(p.sell_price)}</Table.Td>
                      {isAdmin && <Table.Td ta="end" onClick={(e) => e.stopPropagation()}>
                        <Button size="xs" variant="light" leftSection={<IconPackageImport size={14} />} onClick={() => setReceiving(p)}>
                          {t('inventory.receive')}
                        </Button>
                      </Table.Td>}
                    </Table.Tr>
                  )
                })}
              </Table.Tbody>
            </Table>
            {!loaded && <ListSkeleton />}
            {loaded && rows.length === 0 && (
              <Empty icon={<IconBox size={34} strokeWidth={1.4} />} text={t('common.none')}>
                {isAdmin && <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => { setEditing(null); setFormOpen(true) }}>{t('inventory.addProduct')}</Button>}
              </Empty>
            )}
          </Card>
        </Tabs.Panel>
        <Tabs.Panel value="services">
          <ServicesTab />
        </Tabs.Panel>
      </Tabs>

      <ProductForm opened={formOpen} onClose={() => setFormOpen(false)} product={editing} onSaved={() => { load(); if (editing) pulse(`product-${editing.id}`) }} />
      {isAdmin && <ReceiveForm product={receiving} onClose={() => setReceiving(null)} onSaved={() => { load(); if (receiving) pulse(`product-${receiving.id}`) }} />}
      <ProductDrawer
        product={selected}
        onClose={() => setParams({})}
        covered={formOpen || !!receiving}
        onChanged={load}
        onReceive={() => setReceiving(selected)}
        onEdit={() => { setEditing(selected); setFormOpen(true) }}
      />
    </>
  )
}
