import { FormSave } from './SaveBar'
import { StatCard } from './StatCard'
import { useKept } from '../kept'
import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  ActionIcon,
  Autocomplete,
  Badge,
  Button,
  Card,
  Chip,
  Collapse,
  Drawer,
  Group,
  Input,
  Menu,
  Modal,
  NumberInput,
  Popover,
  Progress,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea
} from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { modals, useModals } from '@mantine/modals'
import { ArrowLeftRight, Droplet, Hash, MapPin, LayoutGrid, Milk, PenLine, Syringe, TestTube, User, Users, type LucideIcon, Box as IconBox, ChevronDown, ChevronRight, ChevronUp, Ellipsis as IconDots, Pencil as IconEdit, PackagePlus as IconPackageImport, SlidersHorizontal as IconAdjustments, Trash2 as IconTrash } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Batch, Product, ProductInput, ProductWithStock, StockMovement } from '@shared/types'
import { call, showError, showOk } from '../api'
import { addDays, daysUntil, money, parseYmd, qty, short, ymd } from '../format'
import { useLiveTick } from '../live'
import { useSession } from '../session'
import { confirmAction } from './common'
import { L } from './FieldLabel'
import { ListSkeleton } from './Loading'
import { BranchSelect, MoveBoxes, useMyBranch, type Branches } from './Branches'

const CATEGORIES = ['filler', 'botox', 'thread', 'implant', 'skincare', 'consumable', 'medicine', 'other']
const UNITS = ['ml', 'unit']

const ICONS: Record<string, LucideIcon> = { bottle: Milk, vial: TestTube, syringe: Syringe, none: LayoutGrid, other: PenLine, ml: Droplet, unit: Hash }
/** Icon for a container or a measure; a word the clinic typed gets a neutral one. */
function ItemIcon({ k, size = 16 }: { k: string; size?: number }): JSX.Element {
  const I = ICONS[k] ?? IconBox
  return <I size={size} strokeWidth={1.7} style={{ flexShrink: 0 }} />
}
const r2 = (n: number): number => Math.round(n * 100) / 100
const CONTAINERS = ['bottle', 'vial', 'syringe']

/**
 * A few clear choices as buttons, plus "Other" for the clinic's own word.
 * Every cell keeps its place: "Other" becomes the text box inside its own cell.
 */
function ChoicePick({ k, group, keys, none, value, onChange }: { k: string; group: 'units' | 'containers'; keys: string[]; none?: string; value: string; onChange: (v: string) => void }): JSX.Element {
  const { t } = useTranslation()
  const [typing, setTyping] = useState(false)
  // Units and pieces are one choice; products saved as pieces keep their word.
  const shown = value === 'piece' ? 'unit' : value
  const other = typing || (shown !== '' && !keys.includes(shown))
  const cell = (id: string, text: string, v: string): JSX.Element => {
    const on = !other && shown === v
    return (
      <Button
        key={id}
        role="radio"
        aria-checked={on}
        variant={on ? 'filled' : 'default'}
        fw={500}
        px={6}
        leftSection={<ItemIcon k={id} />}
        onClick={() => {
          setTyping(false)
          if (!on) onChange(v)
        }}
      >
        {text}
      </Button>
    )
  }
  return (
    <Input.Wrapper label={<L k={k} />} labelProps={{ mb: 4 }}>
      <div role="radiogroup" aria-label={t(k)} style={{ display: 'grid', gridAutoFlow: 'column', gridAutoColumns: 'minmax(0, 1fr)', gap: 6 }}>
        {keys.map((x) => cell(x, t(`inventory.pick.${x}`), x))}
        {none && cell('none', none, '')}
        {other ? (
          <TextInput
            aria-label={t('inventory.pick.type')}
            placeholder={t('inventory.pick.type')}
            leftSection={<ItemIcon k="other" />}
            // Older products may hold a built-in word that is no longer a button (e.g. box).
            value={value ? t(`inventory.${group}.${value}`, value) : ''}
            onChange={(e) => {
              setTyping(true)
              onChange(e.currentTarget.value)
            }}
            autoFocus={typing}
          />
        ) : (
          <Button
            role="radio"
            aria-checked={false}
            variant="default"
            fw={500}
            px={6}
            leftSection={<ItemIcon k="other" />}
            onClick={() => {
              setTyping(true)
              onChange('')
            }}
          >
            {t('inventory.pick.other')}
          </Button>
        )}
      </div>
    </Input.Wrapper>
  )
}

/** Pick a suggestion or type anything. Suggestions are saved as keys, so they follow the language. */
function FreePick({ label, group, keys, value, onChange, placeholder, required }: { label: ReactNode; group: string; keys: string[]; value: string; onChange: (v: string) => void; placeholder?: string; required?: boolean }): JSX.Element {
  const { t } = useTranslation()
  const name = (k: string): string => t(`inventory.${group}.${k}`)
  const data = keys.map(name)
  return (
    <Autocomplete
      label={label}
      data={data}
      // Show every suggestion until something new is typed.
      filter={({ options, search }) => (data.includes(search) ? options : options.filter((o) => 'label' in o && o.label.toLowerCase().includes(search.toLowerCase())))}
      value={keys.includes(value) ? name(value) : value}
      onChange={(v) => onChange(keys.find((k) => name(k) === v) ?? v)}
      onFocus={(e) => e.currentTarget.select()}
      placeholder={placeholder}
      required={required}
    />
  )
}

/** How many patients an amount is enough for. */
export function patientsFor(amount: number, usual: number | null): number {
  return usual ? Math.floor(amount / usual + 1e-9) : 0
}

/** A small bottle filled to `level` (0 to 1). */
function Bottle({ level, height = 46 }: { level: number; height?: number }): JSX.Element {
  const l = Math.max(0, Math.min(1, level))
  const h = 27 * l
  return (
    <svg width={height * 0.6} height={height} viewBox="0 0 30 50" style={{ flexShrink: 0 }} aria-hidden>
      <rect x="9" y="2" width="12" height="6" rx="1.5" fill="currentColor" />
      <path d="M11 8v4c0 2-7 3-7 8v25a3 3 0 0 0 3 3h16a3 3 0 0 0 3-3V20c0-5-7-6-7-8V8" fill="none" stroke="currentColor" strokeWidth="2" />
      {h > 0 && <rect x="7" y={45 - h} width="16" height={h} rx="1.5" fill="currentColor" opacity="0.75" />}
    </svg>
  )
}

/** One box drawn as its bottles. Counted products, or many bottles, become a bar. */
function BoxLevel({ product, remaining, total }: { product: Product; remaining: number; total: number }): JSX.Element {
  const n = product.bottles_per_box
  if (!product.container || n > 4) return <Progress value={total ? (remaining / total) * 100 : 0} w={72} color="dark" style={{ flexShrink: 0 }} />
  const per = total / n
  return (
    <Group gap={4} wrap="nowrap">
      {Array.from({ length: n }, (_, i) => (
        <Bottle key={i} level={per ? (remaining - i * per) / per : 0} />
      ))}
    </Group>
  )
}

/** "One box → bottles → total → patients", as small tiles. */
function Flow({ items }: { items: { value: ReactNode; label: string; icon?: ReactNode }[] }): JSX.Element {
  const { i18n } = useTranslation()
  return (
    <Group gap={6} wrap="nowrap" px="xs" py={8} bg="var(--mantine-color-gray-light)" style={{ borderRadius: 'var(--mantine-radius-sm)' }}>
      {items.map((x, i) => (
        <Fragment key={i}>
          {i > 0 && <ChevronRight size={16} style={{ flexShrink: 0, opacity: 0.4, transform: i18n.dir() === 'rtl' ? 'scaleX(-1)' : undefined }} />}
          {/* One line (owner: pop-ups without scrolling): icon, number, then what it is. */}
          <Group gap={6} wrap="nowrap" justify="center" style={{ flex: 1, minWidth: 0 }}>
            {x.icon}
            <Text fw={600} className="num" style={{ whiteSpace: 'nowrap' }}>{x.value}</Text>
            <Text size="xs" c="dimmed" truncate>{x.label}</Text>
          </Group>
        </Fragment>
      ))}
    </Group>
  )
}

const EMPTY: ProductInput = {
  name: '',
  brand: '',
  category: 'filler',
  unit: 'ml',
  units_per_box: 1,
  bottles_per_box: 1,
  container: 'bottle',
  usual_qty: null,
  sell_price: 0,
  cost_price: 0,
  min_stock_alert: 0,
  expires_after_opening_days: null,
  barcode: ''
}

export function ProductForm({ opened, branches, branch, onClose, product, onSaved }: {
  opened: boolean
  branches: Branches
  /** The one shown on the page: a new product starts there. */
  branch: number | null
  onClose: () => void
  product: Product | null
  onSaved: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [mine] = useMyBranch(branches)
  const [inside, setInside] = useState<number[]>([1])
  const [f, setF] = useState<ProductInput>(EMPTY)
  const [perBottle, setPerBottle] = useState(1)
  const [more, setMore] = useState(false)
  const [sealed, setSealed] = useState<Batch[]>([])
  useEffect(() => {
    if (!opened) return
    setF(product ? { ...product, resizeSealed: false } : EMPTY)
    setInside(product ? ((product as ProductWithStock).branch_ids ?? [1]) : [branch ?? mine])
    setPerBottle(product ? r2(product.units_per_box / product.bottles_per_box) : 1)
    setMore(false)
    setSealed([])
    if (product) {
      call<Batch[]>('products:batches', product.id)
        .then((b) => setSealed(b.filter((x) => x.status === 'sealed' && x.qty_remaining === x.qty_total)))
        .catch(showError)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, product])
  const set = <K extends keyof ProductInput>(k: K, v: ProductInput[K]): void => setF((p) => ({ ...p, [k]: v }))

  const unit = f.unit ? t(`inventory.units.${f.unit}`, f.unit) : ''
  const bottled = !!f.container?.trim()
  const item = f.container ? t(`inventory.containers.${f.container}`, f.container) : ''
  const bottles = bottled ? f.bottles_per_box : 1
  const total = r2(bottles * perBottle)
  const size = `${qty(total)} ${unit}`
  const wrongSize = sealed.filter((b) => b.qty_total !== total).length
  const perPatient = f.usual_qty ?? 0

  const save = async (): Promise<void> => {
    const data: ProductInput = { ...f, bottles_per_box: bottles, units_per_box: total, resizeSealed: !!f.resizeSealed && wrongSize > 0, ...(branches.many && { branchIds: inside }) }
    try {
      if (product) await call('products:update', { id: product.id, data })
      else await call('products:create', data)
      showOk(t('common.saved'))
      onSaved()
      onClose()
    } catch (e) {
      showError(e)
    }
  }
  return (
    <Modal opened={opened} onClose={onClose} title={product ? t('inventory.editProduct') : t('inventory.addProduct')} size={760}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Stack gap="sm">
          <SimpleGrid cols={3} spacing="sm">
            <TextInput label={<L k="inventory.name" />} value={f.name} onChange={(e) => set('name', e.currentTarget.value)} required data-autofocus />
            <TextInput label={<L k="inventory.brand" />} value={f.brand ?? ''} onChange={(e) => set('brand', e.currentTarget.value)} />
            <FreePick label={<L k="inventory.category" />} group="categories" keys={CATEGORIES} value={f.category ?? ''} onChange={(v) => set('category', v)} />
          </SimpleGrid>
          {branches.many && (
            // One line, the label beside the branches (owner: the pop-up must not scroll with several branches).
            <Group gap={10} wrap="nowrap" align="center" className="kept-in">
              <Text size="sm" fw={500} style={{ whiteSpace: 'nowrap' }}><L k="branches.keptIn" /></Text>
              <Chip.Group multiple value={inside.map(String)} onChange={(v) => setInside(v.map(Number))}>
                <Group gap={6} style={{ overflowX: 'auto', flexWrap: 'nowrap' }}>
                  {branches.list.map((b) => {
                    // Where it still has boxes it can't be taken away.
                    const has = !!(product as ProductWithStock | null)?.branches?.some((x) => x.branch_id === b.id)
                    return <Chip key={b.id} value={String(b.id)} size="xs" radius="sm" disabled={has && inside.includes(b.id)}>{branches.name(b.id)}</Chip>
                  })}
                </Group>
              </Chip.Group>
            </Group>
          )}

          <ChoicePick k="inventory.inside" group="containers" keys={CONTAINERS} none={t('inventory.pick.none')} value={f.container ?? ''} onChange={(v) => set('container', v)} />
          <ChoicePick k="inventory.measuredIn" group="units" keys={UNITS} value={f.unit} onChange={(v) => set('unit', v)} />
          <SimpleGrid cols={3} spacing="sm">
            <NumberInput disabled={!bottled} label={<L k="inventory.bottles" v={{ item: item || '—' }} />} leftSection={<ItemIcon k={f.container || 'none'} />} value={bottled ? f.bottles_per_box : ''} onChange={(v) => set('bottles_per_box', Number(v) || 0)} min={1} allowDecimal={false} />
            <NumberInput label={<L k={bottled ? 'inventory.perBottle' : 'inventory.perBox'} v={{ unit, item }} />} leftSection={<ItemIcon k={f.unit === 'piece' ? 'unit' : f.unit} />} value={perBottle} onChange={(v) => setPerBottle(Number(v) || 0)} min={0} decimalScale={2} />
            <NumberInput label={<L k="inventory.usual" v={{ unit }} />} leftSection={<User size={16} strokeWidth={1.7} />} value={f.usual_qty ?? ''} onChange={(v) => set('usual_qty', Number(v) || null)} min={0} decimalScale={2} placeholder={t('common.optional')} />
          </SimpleGrid>
          <Flow
            items={[
              { value: 1, label: t('inventory.oneBox'), icon: <IconBox size={18} /> },
              { value: bottled ? `${bottles} × ${qty(perBottle)} ${unit}` : '—', label: item || t('inventory.pick.none'), icon: <ItemIcon k={f.container || 'none'} size={18} /> },
              { value: size, label: t('inventory.inTotal'), icon: <ItemIcon k={f.unit === 'piece' ? 'unit' : f.unit} size={18} /> },
              { value: perPatient ? patientsFor(total, perPatient) : '—', label: t('inventory.patientsApprox'), icon: <Users size={18} /> }
            ]}
          />
          {product && wrongSize > 0 && total > 0 && (
            <Switch
              label={<L k="inventory.resizeSealed" v={{ size }} />}
              description={t('inventory.resizeHint', { n: wrongSize, size })}
              checked={!!f.resizeSealed}
              onChange={(e) => set('resizeSealed', e.currentTarget.checked)}
            />
          )}

          <Group justify="space-between">
            <Text fw={600} size="sm">{t('inventory.secPrice')}</Text>
            <Group gap="lg">
              <Text size="xs" c="dimmed">{t('inventory.pricePerPatient')}: <Text span fw={600} c="var(--mantine-color-text)" className="num">{perPatient > 0 && total > 0 ? money(perPatient * f.sell_price) : '—'}</Text></Text>
              <Text size="xs" c="dimmed">{t('inventory.costPerPatient')}: <Text span fw={600} c="var(--mantine-color-text)" className="num">{perPatient > 0 && total > 0 ? money((f.cost_price / total) * perPatient) : '—'}</Text></Text>
            </Group>
          </Group>
          <SimpleGrid cols={3} spacing="sm">
            <NumberInput label={<L k="inventory.sellPrice" v={{ unit }} />} value={f.sell_price} onChange={(v) => set('sell_price', Number(v) || 0)} min={0} decimalScale={2} thousandSeparator="," hideControls />
            <NumberInput label={<L k="inventory.costPrice" />} value={f.cost_price} onChange={(v) => set('cost_price', Number(v) || 0)} min={0} decimalScale={2} thousandSeparator="," hideControls />
            <NumberInput label={<L k="inventory.minStock" v={{ unit }} />} value={f.min_stock_alert} onChange={(v) => set('min_stock_alert', Number(v) || 0)} min={0} hideControls />
          </SimpleGrid>
          {/* More options float up from their button over the form (owner: opening them must not make the pop-up scroll). */}
          <FormSave
            onCancel={onClose}
            disabled={!f.name.trim() || !f.unit.trim() || total <= 0 || (branches.many && inside.length === 0)}
            start={
              <Popover opened={more} onChange={setMore} position="top-start" width={480} withinPortal={false} trapFocus shadow="md" offset={10}>
                <Popover.Target>
                  <Button size="compact-md" variant="subtle" className="cb-ghost" leftSection={more ? <ChevronDown size={14} /> : <ChevronUp size={14} />} onClick={() => setMore(!more)}>
                    {t(more ? 'inventory.less' : 'inventory.more')}
                  </Button>
                </Popover.Target>
                <Popover.Dropdown>
            <SimpleGrid cols={2} spacing="sm">
              <NumberInput
                label={<L k="inventory.expiresAfterOpening" />}
                value={f.expires_after_opening_days ?? ''}
                onChange={(v) => set('expires_after_opening_days', v === '' ? null : Number(v))}
                min={0}
                placeholder={t('common.optional')}
              />
              <TextInput label={<L k="inventory.barcode" />} value={f.barcode ?? ''} onChange={(e) => set('barcode', e.currentTarget.value)} classNames={{ input: 'ltr' }} />
              {product && <Switch label={<L k="inventory.active" />} checked={f.active !== 0} onChange={(e) => set('active', e.currentTarget.checked ? 1 : 0)} />}
            </SimpleGrid>
                </Popover.Dropdown>
              </Popover>
            }
          />
        </Stack>
      </form>
    </Modal>
  )
}

export function ReceiveForm({ product: open, branches, branch, onClose, onSaved }: {
  product: ProductWithStock | null
  branches: Branches
  /** The one shown on the page: the boxes go there. */
  branch: number | null
  onClose: () => void
  onSaved: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [mine] = useMyBranch(branches)
  const [into, setInto] = useState<number | null>(1)
  const product = useKept(open)
  const [boxes, setBoxes] = useState<number | string>(1)
  const [lot, setLot] = useState('')
  const [expiry, setExpiry] = useState<string | null>(null)
  const [supplier, setSupplier] = useState('')
  const [cost, setCost] = useState<number | string>(0)
  // Same words as the product form: what one bottle (vial, …) holds, or the whole box when nothing is inside.
  const [per, setPer] = useState<number | string>(1)
  useEffect(() => {
    const product = open
    if (product) {
      setInto(branch ?? mine)
      setBoxes(1)
      setLot('')
      setExpiry(null)
      setSupplier('')
      setCost(product.cost_price)
      setPer(r2(product.units_per_box / (product.container ? product.bottles_per_box : 1)))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const unit = product ? t(`inventory.units.${product.unit}`, product.unit) : ''
  const bottles = product?.container ? product.bottles_per_box : 1
  const item = product?.container ? t(`inventory.containers.${product.container}`, product.container) : ''
  // Untouched: exactly the product's own size (no rounding, e.g. 5 ml in 3 bottles).
  const asUsual = !!product && Number(per) === r2(product.units_per_box / bottles)
  const units = asUsual ? product.units_per_box : r2((Number(per) || 0) * bottles)
  const total = r2((Number(boxes) || 0) * units)
  const save = async (): Promise<void> => {
    try {
      await call('products:receive', {
        productId: product!.id,
        boxes: Number(boxes),
        lotNumber: lot,
        expiryDate: expiry,
        supplier,
        costPerBox: Number(cost),
        unitsPerBox: units,
        branchId: into ?? undefined
      })
      showOk(t('common.saved'))
      onSaved()
      onClose()
    } catch (e) {
      showError(e)
    }
  }
  return (
    <Modal opened={!!open} onClose={onClose} title={`${t('inventory.receiveTitle')} — ${product?.name ?? ''}`}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Stack>
          {branches.many && <BranchSelect b={branches} label={<L k="branches.into" />} value={into} onChange={setInto} />}
          <SimpleGrid cols={2}>
            <NumberInput label={<L k="inventory.numBoxes" />} value={boxes} onChange={setBoxes} min={1} max={500} data-autofocus />
            <NumberInput label={item ? <L k="inventory.perBottle" v={{ item, unit }} /> : <L k="inventory.perBox" v={{ unit }} />} value={per} onChange={setPer} min={0.01} decimalScale={2} />
            <TextInput label={<L k="inventory.lot" />} value={lot} onChange={(e) => setLot(e.currentTarget.value)} classNames={{ input: 'ltr' }} />
            <DateInput label={<L k="inventory.expiry" />} value={parseYmd(expiry)} onChange={(d) => setExpiry(ymd(d as Date | null))} valueFormat="YYYY-MM-DD" clearable />
            <TextInput label={<L k="inventory.supplier" />} value={supplier} onChange={(e) => setSupplier(e.currentTarget.value)} />
            {isAdmin && <NumberInput label={<L k="inventory.costPerBox" />} value={cost} onChange={setCost} min={0} decimalScale={2} thousandSeparator="," />}
          </SimpleGrid>
          <Flow
            items={[
              { value: qty(Number(boxes) || 0), label: t('inventory.boxes') },
              { value: `${qty(item ? (Number(boxes) || 0) * bottles : Number(boxes) || 0)} × ${qty(Number(per) || 0)} ${unit}`, label: item || t('inventory.arriving') },
              { value: `${qty(total)} ${unit}`, label: t('inventory.inTotal') },
              ...(product?.usual_qty ? [{ value: patientsFor(total, product.usual_qty), label: t('inventory.patientsApprox') }] : [])
            ]}
          />
          <FormSave onCancel={onClose} label={t('inventory.receive')} />
        </Stack>
      </form>
    </Modal>
  )
}

const Stat = (p: { value: ReactNode; label: string; badge?: ReactNode }): JSX.Element => <StatCard small {...p} />

export function ProductDrawer({ product: open, branches, branch, covered, onClose, onChanged, onReceive, onEdit }: {
  product: ProductWithStock | null
  branches: Branches
  /** Show only what is in this one (null = everything). */
  branch: number | null
  /** A pop-up is open in front: Escape and focus belong to it, not to this panel. */
  covered: boolean
  onClose: () => void
  onChanged: () => void
  onReceive: () => void
  onEdit: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin, canStock } = useSession()
  const product = useKept(open)
  const [found, setBatches] = useState<Batch[] | null>(null)
  const everywhere = found ?? []
  const batches = branch === null ? everywhere : everywhere.filter((b) => b.branch_id === branch)
  const [moving, setMoving] = useState<Batch[] | null>(null)
  const [moves, setMoves] = useState<StockMovement[] | null>(null)
  const [showClosed, setShowClosed] = useState(false)
  const inFront = useModals().modals.length > 0 || covered || !!moving
  const tick = useLiveTick()
  const load = useCallback(() => {
    if (!product) return
    call<Batch[]>('products:batches', product.id).then(setBatches).catch(showError)
    call<StockMovement[]>('products:movements', product.id).then(setMoves).catch(showError)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id, !!open, tick])
  useEffect(load, [load])
  useEffect(() => {
    setBatches(null)
    setMoves(null)
    setShowClosed(false)
  }, [product?.id])

  const after = (): void => {
    load()
    onChanged()
  }

  const openBox = async (b: Batch): Promise<void> => {
    if (!(await confirmAction({ title: t('inventory.openBox'), message: t('inventory.openBoxConfirm') }))) return
    try {
      await call('products:openBox', b.id)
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
          <NumberInput label={<L k="inventory.newQty" />} defaultValue={q} min={canStock('remove') ? 0 : q} max={canStock('add') ? undefined : q} decimalScale={2} onChange={(v) => (q = Number(v))} data-autofocus />
          <TextInput label={<L k="common.notes" />} onChange={(e) => (note = e.currentTarget.value)} />
        </Stack>
      ),
      labels: { confirm: t('common.save'), cancel: t('common.cancel') },
      onConfirm: () => call('products:adjust', { id: b.id, qty: q, note }).then(after).catch(showError)
    })
  }

  if (!product) return <Drawer opened={false} onClose={onClose}>{null}</Drawer>

  const unit = t(`inventory.units.${product.unit}`, product.unit)
  const usual = product.usual_qty
  const opened = batches.filter((b) => b.status === 'opened')
  const sealed = batches.filter((b) => b.status === 'sealed')
  const closed = batches.filter((b) => b.status === 'finished' || b.status === 'discarded')
  const low = branch === null && product.min_stock_alert > 0 && product.stock <= product.min_stock_alert

  // Identical sealed boxes are one row ("5 ×"), in the order they will be used.
  const groups = new Map<string, Batch[]>()
  for (const b of sealed) {
    const k = [b.branch_id, b.lot_number, b.expiry_date, b.qty_remaining, b.qty_total, b.received_at.slice(0, 10)].join('|')
    groups.set(k, [...(groups.get(k) ?? []), b])
  }

  const expiryText = (date: string | null, key = 'inventory.expiresOn'): JSX.Element => {
    if (!date) return <Text size="xs" c="dimmed">{t('inventory.noExpiry')}</Text>
    const d = daysUntil(date)
    return (
      <Text size="xs" c={d < 0 ? 'red' : d < (key === 'inventory.useBy' ? 3 : 60) ? 'orange.8' : 'dimmed'}>
        {d < 0 ? `${t('inventory.expired')} ${date}` : t(key, { date })}
      </Text>
    )
  }
  const lotText = (b: Batch): JSX.Element => (
    <Text size="xs" c="dimmed">{b.lot_number ? <span className="ltr">{b.lot_number}</span> : t('inventory.noLot')}</Text>
  )
  const place = (b: Batch): JSX.Element | false => branches.many && (
    <Text size="xs" c="dimmed"><MapPin size={12} style={{ verticalAlign: '-2px' }} /> {branches.name(b.branch_id)}</Text>
  )
  const menu = (b: Batch, one: boolean, all: Batch[] = [b]): JSX.Element => (
    <Menu>
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" aria-label={t('inventory.adjust')}><IconDots size={16} /></ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {branches.many && canStock('both') && <Menu.Item leftSection={<ArrowLeftRight size={14} />} onClick={() => setMoving(all)}>{t('branches.move')}</Menu.Item>}
        <Menu.Item leftSection={<IconAdjustments size={14} />} onClick={() => adjust(b)}>{t(one ? 'inventory.adjustOne' : 'inventory.adjust')}</Menu.Item>
        {canStock('remove') && <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => discard(b)}>{t(one ? 'inventory.discardOne' : 'inventory.discard')}</Menu.Item>}
      </Menu.Dropdown>
    </Menu>
  )

  return (
    <Drawer opened={!!open} onClose={onClose} size="lg" position="right" closeOnEscape={!inFront} trapFocus={!inFront}
      title={
        <div>
          <Text fw={600} size="lg" lh={1.2}>{product.name}</Text>
          <Text size="xs" c="dimmed">
            {[product.brand, product.category && t(`inventory.categories.${product.category}`, product.category), `${money(product.sell_price)} / ${unit}`].filter(Boolean).join(' · ')}
          </Text>
        </div>
      }
    >
      <Stack>
        {canStock('add') && (
          <Group gap="xs" grow>
            <Button leftSection={<IconPackageImport size={16} />} onClick={onReceive}>{t('inventory.receive')}</Button>
            {isAdmin && <Button variant="default" leftSection={<IconEdit size={16} />} onClick={onEdit}>{t('common.edit')}</Button>}
          </Group>
        )}
        <SimpleGrid cols={usual ? 3 : 2} spacing="xs">
          <Stat
            value={`${qty(product.stock)} ${unit}`}
            label={t('inventory.left')}
            badge={low && <Badge size="sm" variant="light" color="orange">{t('dashboard.lowStock')}</Badge>}
          />
          {usual && <Stat value={patientsFor(product.usable, usual)} label={t('inventory.patientsApprox')} />}
          <Stat value={found ? sealed.length : product.sealed_boxes} label={t('inventory.sealedBoxes')} />
        </SimpleGrid>
        <Tabs defaultValue="boxes">
          <Tabs.List>
            <Tabs.Tab value="boxes">{t('inventory.boxes')}</Tabs.Tab>
            <Tabs.Tab value="history">{t('inventory.movements')}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="boxes" pt="sm">
            {!found ? <ListSkeleton rows={4} /> : (
            <>
            <Text size="sm" fw={600} mb={6}>{t('inventory.inUse')}</Text>
            <Stack gap="xs">
              {opened.length === 0 && (
                <Text size="sm" c="dimmed">{t(sealed.length ? 'inventory.noneOpen' : 'common.none')}</Text>
              )}
              {opened.map((b) => (
                <Card key={b.id} withBorder padding="sm">
                  <Group wrap="nowrap">
                    <BoxLevel product={product} remaining={b.qty_remaining} total={b.qty_total} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Group gap={6} align="baseline">
                        <Text fw={600} size="lg" className="num">{qty(b.qty_remaining)}</Text>
                        <Text size="sm" c="dimmed">{t('inventory.ofTotal', { total: qty(b.qty_total), unit })}</Text>
                        {usual && <Badge size="sm" variant="light" color="gray">{t('inventory.enoughFor', { n: patientsFor(b.qty_remaining, usual) })}</Badge>}
                      </Group>
                      <Group gap={10}>
                        {place(b)}
                        {lotText(b)}
                        {expiryText(b.expiry_date)}
                        {product.expires_after_opening_days != null && b.opened_at && expiryText(addDays(b.opened_at, product.expires_after_opening_days), 'inventory.useBy')}
                        <Text size="xs" c="dimmed">{t('inventory.openedAt')} {short(b.opened_at)}{b.opened_by_name ? ` · ${b.opened_by_name}` : ''}</Text>
                      </Group>
                    </div>
                    {canStock('any') && menu(b, false)}
                  </Group>
                </Card>
              ))}
            </Stack>

            <Text size="sm" fw={600} mt="md" mb={6}>{t('inventory.sealedBoxes')}</Text>
            <Stack gap="xs">
              {sealed.length === 0 && <Text size="sm" c="dimmed">{t('inventory.noSealed')}</Text>}
              {[...groups.values()].map((g) => {
                const b = g[0]
                return (
                  <Card key={b.id} withBorder padding="sm">
                    <Group wrap="nowrap">
                      <Group gap={6} wrap="nowrap" w={72} style={{ flexShrink: 0 }}>
                        <IconBox size={26} strokeWidth={1.6} />
                        <Text fw={600} size="lg" className="num ltr">× {g.length}</Text>
                      </Group>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <Text size="sm" fw={500}>{t('inventory.inEach', { size: `${qty(b.qty_remaining)} ${unit}` })}</Text>
                        <Group gap={10}>
                          {place(b)}
                          {lotText(b)}
                          {expiryText(b.expiry_date)}
                          <Text size="xs" c="dimmed">{t('inventory.received')} <span className="num">{b.received_at.slice(0, 10)}</span></Text>
                        </Group>
                      </div>
                      {canStock('any') && (
                        <Group gap={4} wrap="nowrap">
                          <Button size="xs" variant="default" onClick={() => void openBox(b)}>{t('inventory.openBox')}</Button>
                          {menu(b, g.length > 1, g)}
                        </Group>
                      )}
                    </Group>
                  </Card>
                )
              })}
            </Stack>

            {closed.length > 0 && (
              <>
                <Button mt="md" variant="subtle" color="gray" size="xs" leftSection={showClosed ? <ChevronUp size={14} /> : <ChevronDown size={14} />} onClick={() => setShowClosed(!showClosed)}>
                  {t('inventory.closedBoxes')} ({closed.length})
                </Button>
                <Collapse in={showClosed}>
                  <Stack gap={4} mt={4}>
                    {closed.slice(0, 20).map((b) => (
                      <Group key={b.id} gap="sm" px="xs">
                        <Badge size="sm" variant="light" color={b.status === 'discarded' ? 'red' : 'gray'}>{t(`inventory.${b.status}`)}</Badge>
                        <Text size="xs" c="dimmed" className="num">{qty(b.qty_total)} {unit}</Text>
                        {lotText(b)}
                        {b.opened_at && <Text size="xs" c="dimmed">{t('inventory.openedAt')} {short(b.opened_at)}</Text>}
                      </Group>
                    ))}
                  </Stack>
                </Collapse>
              </>
            )}
            </>
            )}
          </Tabs.Panel>
          <Tabs.Panel value="history" pt="sm">
            {!moves && <ListSkeleton />}
            <Table.ScrollContainer minWidth={520}>
              <Table striped>
                <Table.Tbody>
                  {moves?.map((m) => (
                    <Table.Tr key={m.id}>
                      <Table.Td className="num" w={160}>{short(m.at)}</Table.Td>
                      <Table.Td>{t(`inventory.move.${m.type}`, m.type)}</Table.Td>
                      <Table.Td className="num" c={m.qty < 0 ? 'red' : m.qty > 0 ? 'teal' : undefined}>{m.qty > 0 ? '+' : ''}{qty(m.qty)}</Table.Td>
                      <Table.Td className="ltr">{m.lot_number}</Table.Td>
                      <Table.Td>{m.patient_name}{m.invoice_number ? ` (#${m.invoice_number})` : ''}</Table.Td>
                      <Table.Td c="dimmed">{m.user_name}</Table.Td>
                      <Table.Td c="dimmed">{m.type === 'transfer' ? t('branches.fromTo', { from: branches.name(m.from_branch), to: branches.name(m.to_branch) }) : m.note}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Tabs.Panel>
        </Tabs>
      </Stack>
      <MoveBoxes boxes={moving} product={product} b={branches} onClose={() => setMoving(null)} onMoved={after} />
    </Drawer>
  )
}
