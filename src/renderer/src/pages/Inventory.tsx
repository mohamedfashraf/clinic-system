import { ListSkeleton, PageLoader } from '../components/Loading'
import { useLiveTick } from '../live'
import { L } from '../components/FieldLabel'
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Drawer,
  Group,
  Menu,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  Tooltip
} from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { modals } from '@mantine/modals'
import { Box as IconBox, PackageX as IconBoxOff, Ellipsis as IconDots, Pencil as IconEdit, PackagePlus as IconPackageImport, Plus as IconPlus, Search as IconSearch, SlidersHorizontal as IconAdjustments, Trash2 as IconTrash, Eye as IconEye, EyeOff as IconEyeOff, Stethoscope as IconStethoscope } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Batch, Product, ProductInput, ProductWithStock, Service, StockMovement } from '@shared/types'
import { call, showError, showOk } from '../api'
import { daysUntil, money, parseYmd, qty, short, ymd } from '../format'
import { useSession } from '../session'
import { PageHeader, confirmAction } from '../components/common'

const CATEGORIES = ['filler', 'botox', 'thread', 'implant', 'skincare', 'consumable', 'medicine', 'other']
const UNITS = ['ml', 'unit', 'piece', 'vial', 'syringe', 'box']

const EMPTY: ProductInput = {
  name: '',
  brand: '',
  category: 'filler',
  unit: 'ml',
  units_per_box: 1,
  sell_price: 0,
  cost_price: 0,
  min_stock_alert: 0,
  expires_after_opening_days: null,
  barcode: ''
}

function ProductForm({ opened, onClose, product, onSaved }: { opened: boolean; onClose: () => void; product: Product | null; onSaved: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [f, setF] = useState<ProductInput>(EMPTY)
  useEffect(() => {
    if (opened) setF(product ? { ...product } : EMPTY)
  }, [opened, product])
  const set = <K extends keyof ProductInput>(k: K, v: ProductInput[K]): void => setF((p) => ({ ...p, [k]: v }))
  const save = async (): Promise<void> => {
    try {
      if (product) await call('products:update', { id: product.id, data: f })
      else await call('products:create', f)
      showOk(t('common.saved'))
      onSaved()
      onClose()
    } catch (e) {
      showError(e)
    }
  }
  return (
    <Modal opened={opened} onClose={onClose} title={product ? t('inventory.editProduct') : t('inventory.addProduct')} size="lg">
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Stack>
          <SimpleGrid cols={2}>
            <TextInput label={<L k="inventory.name" />} value={f.name} onChange={(e) => set('name', e.currentTarget.value)} required data-autofocus />
            <TextInput label={<L k="inventory.brand" />} value={f.brand ?? ''} onChange={(e) => set('brand', e.currentTarget.value)} />
            <Select
              label={<L k="inventory.category" />}
              data={CATEGORIES.map((c) => ({ value: c, label: t(`inventory.categories.${c}`) }))}
              value={f.category}
              onChange={(v) => set('category', v)}
            />
            <Select
              label={<L k="inventory.unit" />}
              data={UNITS.map((u) => ({ value: u, label: t(`inventory.units.${u}`) }))}
              value={f.unit}
              onChange={(v) => set('unit', v ?? 'unit')}
              allowDeselect={false}
            />
            <NumberInput label={<L k="inventory.unitsPerBox" />} value={f.units_per_box} onChange={(v) => set('units_per_box', Number(v) || 0)} min={0.01} decimalScale={2} />
            <NumberInput label={<L k="inventory.sellPrice" />} value={f.sell_price} onChange={(v) => set('sell_price', Number(v) || 0)} min={0} decimalScale={2} thousandSeparator="," />
            <NumberInput label={<L k="inventory.costPrice" />} value={f.cost_price} onChange={(v) => set('cost_price', Number(v) || 0)} min={0} decimalScale={2} thousandSeparator="," />
            <NumberInput label={<L k="inventory.minStock" />} value={f.min_stock_alert} onChange={(v) => set('min_stock_alert', Number(v) || 0)} min={0} />
            <NumberInput
              label={<L k="inventory.expiresAfterOpening" />}
              value={f.expires_after_opening_days ?? ''}
              onChange={(v) => set('expires_after_opening_days', v === '' ? null : Number(v))}
              min={0}
              placeholder={t('common.optional')}
            />
            <TextInput label={<L k="inventory.barcode" />} value={f.barcode ?? ''} onChange={(e) => set('barcode', e.currentTarget.value)} classNames={{ input: 'ltr' }} />
          </SimpleGrid>
          {product && <Switch label={<L k="inventory.active" />} checked={f.active !== 0} onChange={(e) => set('active', e.currentTarget.checked ? 1 : 0)} />}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit">{t('common.save')}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

function ReceiveForm({ product, onClose, onSaved }: { product: ProductWithStock | null; onClose: () => void; onSaved: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [boxes, setBoxes] = useState<number | string>(1)
  const [lot, setLot] = useState('')
  const [expiry, setExpiry] = useState<string | null>(null)
  const [supplier, setSupplier] = useState('')
  const [cost, setCost] = useState<number | string>(0)
  const [units, setUnits] = useState<number | string>(1)
  useEffect(() => {
    if (product) {
      setBoxes(1)
      setLot('')
      setExpiry(null)
      setSupplier('')
      setCost(product.cost_price)
      setUnits(product.units_per_box)
    }
  }, [product])
  const save = async (): Promise<void> => {
    try {
      await call('products:receive', {
        productId: product!.id,
        boxes: Number(boxes),
        lotNumber: lot,
        expiryDate: expiry,
        supplier,
        costPerBox: Number(cost),
        unitsPerBox: Number(units)
      })
      showOk(t('common.saved'))
      onSaved()
      onClose()
    } catch (e) {
      showError(e)
    }
  }
  return (
    <Modal opened={!!product} onClose={onClose} title={`${t('inventory.receiveTitle')} — ${product?.name ?? ''}`}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Stack>
          <SimpleGrid cols={2}>
            <NumberInput label={<L k="inventory.numBoxes" />} value={boxes} onChange={setBoxes} min={1} max={500} data-autofocus />
            <NumberInput label={`${t('inventory.unitsPerBox')} (${product ? t(`inventory.units.${product.unit}`, product.unit) : ''})`} value={units} onChange={setUnits} min={0.01} decimalScale={2} />
            <TextInput label={<L k="inventory.lot" />} value={lot} onChange={(e) => setLot(e.currentTarget.value)} classNames={{ input: 'ltr' }} />
            <DateInput label={<L k="inventory.expiry" />} value={parseYmd(expiry)} onChange={(d) => setExpiry(ymd(d as Date | null))} valueFormat="YYYY-MM-DD" clearable />
            <TextInput label={<L k="inventory.supplier" />} value={supplier} onChange={(e) => setSupplier(e.currentTarget.value)} />
            <NumberInput label={<L k="inventory.costPerBox" />} value={cost} onChange={setCost} min={0} decimalScale={2} thousandSeparator="," />
          </SimpleGrid>
          <Button type="submit" leftSection={<IconPackageImport size={18} />}>{t('inventory.receive')}</Button>
        </Stack>
      </form>
    </Modal>
  )
}

const STATUS_COLOR: Record<string, string> = { opened: 'teal', sealed: 'dark', finished: 'gray', discarded: 'red' }

function ProductDrawer({ product, onClose, onChanged, onReceive, onEdit }: {
  product: ProductWithStock | null
  onClose: () => void
  onChanged: () => void
  onReceive: () => void
  onEdit: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [batches, setBatches] = useState<Batch[]>([])
  const [moves, setMoves] = useState<StockMovement[]>([])
  const tick = useLiveTick()
  const load = useCallback(() => {
    if (!product) return
    call<Batch[]>('products:batches', product.id).then(setBatches).catch(showError)
    call<StockMovement[]>('products:movements', product.id).then(setMoves).catch(showError)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id, tick])
  useEffect(load, [load])

  const after = (): void => {
    load()
    onChanged()
  }

  const open = async (b: Batch): Promise<void> => {
    if (!(await confirmAction({ title: t('inventory.openBox'), message: t('inventory.openBoxConfirm') }))) return
    try {
      await call('products:openBox', b.id)
      showOk(t('inventory.boxOpened'))
      after()
    } catch (e) {
      showError(e)
    }
  }

  const discard = (b: Batch): void => {
    let note = ''
    modals.openConfirmModal({
      title: t('inventory.discard'),
      children: <Textarea label={<L k="inventory.discardReason" />} onChange={(e) => (note = e.currentTarget.value)} data-autofocus />,
      labels: { confirm: t('inventory.discard'), cancel: t('common.cancel') },
      confirmProps: { color: 'red' },
      onConfirm: () => call('products:discard', { id: b.id, note }).then(after).catch(showError)
    })
  }

  const adjust = (b: Batch): void => {
    let q = b.qty_remaining
    let note = ''
    modals.openConfirmModal({
      title: t('inventory.adjust'),
      children: (
        <Stack>
          <NumberInput label={<L k="inventory.newQty" />} defaultValue={q} min={0} decimalScale={2} onChange={(v) => (q = Number(v))} data-autofocus />
          <TextInput label={<L k="common.notes" />} onChange={(e) => (note = e.currentTarget.value)} />
        </Stack>
      ),
      labels: { confirm: t('common.save'), cancel: t('common.cancel') },
      onConfirm: () => call('products:adjust', { id: b.id, qty: q, note }).then(after).catch(showError)
    })
  }

  const active = batches.filter((b) => b.status === 'opened' || b.status === 'sealed')
  const closed = batches.filter((b) => b.status === 'finished' || b.status === 'discarded')

  const row = (b: Batch): JSX.Element => {
    const exp = b.expiry_date ? daysUntil(b.expiry_date) : null
    return (
      <Table.Tr key={b.id} bg={b.status === 'opened' ? 'var(--mantine-color-teal-light)' : undefined}>
        <Table.Td>
          <Badge color={STATUS_COLOR[b.status]} variant={b.status === 'opened' ? 'filled' : 'light'}>{t(`inventory.${b.status}`)}</Badge>
        </Table.Td>
        <Table.Td className="ltr">{b.lot_number ?? <Text size="sm" c="dimmed">{t('inventory.noLot')}</Text>}</Table.Td>
        <Table.Td>
          {b.expiry_date ? (
            <Text size="sm" c={exp !== null && exp < 0 ? 'red' : exp !== null && exp < 60 ? 'orange' : undefined}>
              {b.expiry_date}
            </Text>
          ) : (
            <Text size="sm" c="dimmed">{t('inventory.noExpiry')}</Text>
          )}
        </Table.Td>
        <Table.Td className="num">{qty(b.qty_remaining)} / {qty(b.qty_total)}</Table.Td>
        <Table.Td>
          <Text size="xs" c="dimmed">
            {b.opened_at ? `${t('inventory.openedAt')} ${short(b.opened_at)}${b.opened_by_name ? ' · ' + b.opened_by_name : ''}` : `${t('inventory.received')} ${b.received_at.slice(0, 10)}`}
          </Text>
        </Table.Td>
        {isAdmin && <Table.Td>
          <Group gap={4} wrap="nowrap" justify="flex-end">
            {b.status === 'sealed' && (
              <Button size="xs" leftSection={<IconBox size={14} />} onClick={() => void open(b)}>
                {t('inventory.openBox')}
              </Button>
            )}
            {(b.status === 'sealed' || b.status === 'opened') && (
              <Menu>
                <Menu.Target>
                  <ActionIcon variant="subtle"><IconDots size={16} /></ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item leftSection={<IconAdjustments size={14} />} onClick={() => adjust(b)}>{t('inventory.adjust')}</Menu.Item>
                  <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => discard(b)}>{t('inventory.discard')}</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        </Table.Td>}
      </Table.Tr>
    )
  }

  return (
    <Drawer opened={!!product} onClose={onClose} size="xl" position="right" title={product?.name}>
      {product && (
        <Stack>
          <Group justify="space-between">
            <Group>
              <ThemeIcon size={38} variant="light" color="dark">
                <IconBox size={20} />
              </ThemeIcon>
              <div>
                <Group gap={8}>
                  <Text size="lg" fw={700} className="num">{qty(product.stock)} {t(`inventory.units.${product.unit}`, product.unit)}</Text>
                  {product.min_stock_alert > 0 && product.stock <= product.min_stock_alert && (
                    <Badge size="sm" variant="light" color="orange">{t('dashboard.lowStock')}</Badge>
                  )}
                </Group>
                <Text size="sm" c="dimmed">
                  {[product.brand, `${money(product.sell_price)} / ${t(`inventory.units.${product.unit}`, product.unit)}`].filter(Boolean).join(' · ')}
                </Text>
              </div>
            </Group>
            <Group>
              {isAdmin && <Button variant="default" leftSection={<IconEdit size={16} />} onClick={onEdit}>{t('common.edit')}</Button>}
              {isAdmin && <Button leftSection={<IconPackageImport size={16} />} onClick={onReceive}>{t('inventory.receive')}</Button>}
            </Group>
          </Group>
          <Tabs defaultValue="boxes">
            <Tabs.List>
              <Tabs.Tab value="boxes">{t('inventory.boxes')} ({active.length})</Tabs.Tab>
              <Tabs.Tab value="history">{t('inventory.movements')}</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="boxes" pt="sm">
              {active.length === 0 ? (
                <Stack align="center" py="lg">
                  <IconBoxOff size={40} color="gray" />
                  {isAdmin ? (
                    <Button leftSection={<IconPackageImport size={16} />} onClick={onReceive}>{t('inventory.receive')}</Button>
                  ) : (
                    <Text size="sm" c="dimmed">{t('common.none')}</Text>
                  )}
                </Stack>
              ) : (
                <Table>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th w={100}>{t('common.status')}</Table.Th>
                      <Table.Th>{t('inventory.lot')}</Table.Th>
                      <Table.Th>{t('inventory.expiry')}</Table.Th>
                      <Table.Th>{t('inventory.remaining')}</Table.Th>
                      <Table.Th>{t('inventory.boxInfo')}</Table.Th>
                      {isAdmin && <Table.Th />}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>{active.map(row)}</Table.Tbody>
                </Table>
              )}
              {closed.length > 0 && (
                <>
                  <Text size="sm" c="dimmed" mt="md" mb={4}>{t('inventory.finished')} / {t('inventory.discarded')}</Text>
                  <Table style={{ opacity: 0.6 }}>
                    <Table.Tbody>{closed.slice(0, 20).map(row)}</Table.Tbody>
                  </Table>
                </>
              )}
            </Tabs.Panel>
            <Tabs.Panel value="history" pt="sm">
              <Table striped>
                <Table.Tbody>
                  {moves.map((m) => (
                    <Table.Tr key={m.id}>
                      <Table.Td className="num" w={140}>{short(m.at)}</Table.Td>
                      <Table.Td>{t(`inventory.move.${m.type}`, m.type)}</Table.Td>
                      <Table.Td className="num" c={m.qty < 0 ? 'red' : m.qty > 0 ? 'teal' : undefined}>{m.qty > 0 ? '+' : ''}{qty(m.qty)}</Table.Td>
                      <Table.Td className="ltr">{m.lot_number}</Table.Td>
                      <Table.Td>{m.patient_name}{m.invoice_number ? ` (#${m.invoice_number})` : ''}</Table.Td>
                      <Table.Td c="dimmed">{m.user_name}</Table.Td>
                      <Table.Td c="dimmed">{m.note}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Tabs.Panel>
          </Tabs>
        </Stack>
      )}
    </Drawer>
  )
}

function ServiceModal({ service, onClose }: { service: Partial<Service> | null; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [price, setPrice] = useState<number | string>(0)
  useEffect(() => {
    if (service) {
      setName(service.name ?? '')
      setPrice(service.price ?? 0)
    }
  }, [service])
  return (
    <Modal opened={!!service} onClose={onClose} title={service?.id ? t('inventory.editService') : t('inventory.addService')} size="sm">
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
    <Card withBorder>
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
        <Stack align="center" py="xl" gap="xs">
          <IconStethoscope size={34} strokeWidth={1.4} color="var(--mantine-color-dimmed)" />
          <Text c="dimmed" size="sm">{t('common.none')}</Text>
          {isAdmin && (
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => setEditing({ name: '', price: 0 })}>
              {t('inventory.addService')}
            </Button>
          )}
        </Stack>
      ) : (
        <Table highlightOnHover verticalSpacing={8}>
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
      <Tabs defaultValue={params.get('tab') === 'services' ? 'services' : 'products'}>
        <Tabs.List mb="md">
          <Tabs.Tab value="products">{t('inventory.products')}</Tabs.Tab>
          <Tabs.Tab value="services">{t('inventory.services')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="products">
          <Card withBorder>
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
                  <Table.Th>{t('inventory.sellPrice')}</Table.Th>
                  {isAdmin && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {filtered.map((p) => {
                  const low = p.min_stock_alert > 0 && p.stock <= p.min_stock_alert
                  const exp = p.next_expiry ? daysUntil(p.next_expiry) : null
                  return (
                    <Table.Tr key={p.id} className="clickable-row" onClick={() => setParams({ product: String(p.id) })} style={{ opacity: p.active ? 1 : 0.5 }}>
                      <Table.Td fw={500}>
                        {p.name} {p.brand && <Text span size="xs" c="dimmed">· {p.brand}</Text>}
                      </Table.Td>
                      <Table.Td>{p.category ? t(`inventory.categories.${p.category}`, p.category) : ''}</Table.Td>
                      <Table.Td>
                        <Badge color={p.stock <= 0 ? 'red' : low ? 'orange' : 'teal'} variant="light" className="num">
                          {qty(p.stock)} {t(`inventory.units.${p.unit}`, p.unit)}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4}>
                          {p.opened_boxes > 0 && <Badge size="sm" color="teal">{p.opened_boxes} {t('inventory.opened')}</Badge>}
                          {p.sealed_boxes > 0 && <Badge size="sm" variant="light">{p.sealed_boxes} {t('inventory.sealed')}</Badge>}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        {p.next_expiry ? <Text size="sm" c={exp! < 0 ? 'red' : exp! < 60 ? 'orange' : undefined}>{p.next_expiry}</Text> : '—'}
                      </Table.Td>
                      <Table.Td className="num">{money(p.sell_price)}</Table.Td>
                      {isAdmin && <Table.Td onClick={(e) => e.stopPropagation()}>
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
              <Stack align="center" py="xl">
                <IconBox size={40} color="gray" />
                <Text c="dimmed">{t('common.none')}</Text>
                {isAdmin && <Button onClick={() => { setEditing(null); setFormOpen(true) }}>{t('inventory.addProduct')}</Button>}
              </Stack>
            )}
          </Card>
        </Tabs.Panel>
        <Tabs.Panel value="services">
          <ServicesTab />
        </Tabs.Panel>
      </Tabs>

      <ProductForm opened={formOpen} onClose={() => setFormOpen(false)} product={editing} onSaved={load} />
      {isAdmin && <ReceiveForm product={receiving} onClose={() => setReceiving(null)} onSaved={load} />}
      <ProductDrawer
        product={selected}
        onClose={() => setParams({})}
        onChanged={load}
        onReceive={() => setReceiving(selected)}
        onEdit={() => { setEditing(selected); setFormOpen(true) }}
      />
    </>
  )
}
