import { useLiveTick } from '../live'
import { L } from '../components/FieldLabel'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ActionIcon,
  Anchor,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Divider,
  Grid,
  Group,
  NumberInput,
  SegmentedControl,
  Tooltip,
  Select,
  Stack,
  Text,
  Textarea,
  Autocomplete,
  TextInput,
  ThemeIcon,
  Title
} from '@mantine/core'
import { DatePicker } from '@mantine/dates'
import { Check as IconCheck, CircleCheck as IconCircleCheck, Info as IconInfoCircle, Package as IconPackage, Plus as IconPlus, Stethoscope as IconStethoscope, Trash2 as IconTrash, UserPlus as IconUserPlus, RotateCcw as IconReset, ShoppingCart as IconCart } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CURRENCIES } from '@shared/types'
import type {
  Amounts,
  CreateInvoiceResult,
  InvoiceItemInput,
  Lang,
  PatientListRow,
  PaymentMethod,
  ProductWithStock,
  Service
} from '@shared/types'
import { call, showError, showOk } from '../api'
import { codeText } from '../exceptions'
import { currencyLabel, docNo, money, parseYmd, qty as fmtQty, ymd } from '../format'
import { useSession } from '../session'
import { PatientPicker } from '../components/common'
import { DetailChip } from '../components/DetailChip'
import { Amount } from '../components/Amount'
import { Empty } from '../components/Empty'
import { BranchSelect, useBranches, useMyBranch } from '../components/Branches'
import PatientForm from '../components/PatientForm'
import { METHODS, ReceiptActions, ReceiptView } from '../components/InvoiceDrawer'

interface Line extends Omit<InvoiceItemInput, 'unitPrice'> {
  /** '' = not typed yet (sale in another currency). */
  unitPrice: number | ''
  key: number
  unit?: string
  stock?: number
  /** Catalog price, in the main currency. In another currency the price is typed; nothing is converted. */
  basePrice?: number
}

let keySeq = 1

interface PickOption {
  value: string
  label: string
  right: string
  warn?: boolean
  disabled?: boolean
}

/** Searchable "add item" picker: choose one and it is added as a line; the box clears for the next one. */
function AddPicker({ icon, placeholder, options, onPick }: { icon: JSX.Element; placeholder: string; options: PickOption[]; onPick: (id: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const byValue = new Map(options.map((o) => [o.value, o]))
  return (
    <Select
      style={{ flex: '1 1 200px' }}
      searchable
      clearable={false}
      value={null}
      searchValue={search}
      onSearchChange={setSearch}
      placeholder={placeholder}
      leftSection={icon}
      nothingFoundMessage={t('common.none')}
      data={options.map((o) => ({ value: o.value, label: o.label, disabled: o.disabled }))}
      maxDropdownHeight={280}
      comboboxProps={{ transitionProps: { duration: 0 } }}
      renderOption={({ option }) => {
        const o = byValue.get(option.value)
        return (
          <Group justify="space-between" wrap="nowrap" w="100%" gap="sm">
            <Text size="sm">{option.label}</Text>
            <Text size="xs" c={o?.warn ? 'orange' : 'dimmed'} className="num" style={{ flexShrink: 0 }}>
              {o?.right}
            </Text>
          </Group>
        )
      }}
      onChange={(v) => {
        if (v) onPick(Number(v))
        setSearch('')
      }}
    />
  )
}

export default function NewInvoice(): JSX.Element {
  const { t, i18n } = useTranslation()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const { settings, user, isAdmin, can } = useSession()

  const [patientId, setPatientId] = useState<number | null>(params.get('patient') ? Number(params.get('patient')) : null)
  const [patient, setPatient] = useState<PatientListRow | undefined>()
  const [servicesFound, setServices] = useState<Service[] | null>(null)
  const services = servicesFound ?? []
  const [products, setProducts] = useState<ProductWithStock[]>([])
  const [lines, setLines] = useState<Line[]>([])
  const [discount, setDiscount] = useState<number | string>(0)
  // Discount can be typed as money or as a percentage of the subtotal.
  const [discountPct, setDiscountPct] = useState(false)
  const [paid, setPaid] = useState<number | string>(0)
  const [paidTouched, setPaidTouched] = useState(false)
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [area, setArea] = useState('')
  const [notes, setNotes] = useState('')
  const [doctorNotes, setDoctorNotes] = useState('')
  const [followup, setFollowup] = useState<string | null>(null)
  const [lang, setLang] = useState<Lang>(settings?.receiptDefaultLang ?? (i18n.language as Lang))
  const [emailDoctor, setEmailDoctor] = useState(!!settings?.email.enabled && !!settings.email.autoSend)
  const [busy, setBusy] = useState(false)
  // Who did the procedure (doctor or assistant). Printed on the receipt.
  const [performedBy, setPerformedBy] = useState(user?.displayName ?? '')
  const [staffNames, setStaffNames] = useState<string[]>([])
  const tick = useLiveTick()
  // Products come out of the branch this device works in.
  const branches = useBranches()
  const [branch, setBranch] = useMyBranch(branches)
  const branchId = branches.many ? branch : undefined
  const [newPatient, setNewPatient] = useState(false)
  const [result, setResult] = useState<CreateInvoiceResult | null>(null)

  // Always load the chosen patient's balance and allergies so the warnings show,
  // including for a patient just created from this screen.
  useEffect(() => {
    if (!patientId) return setPatient(undefined)
    call<{ patient: PatientListRow; balance: Amounts }>('patients:profile', patientId)
      .then((p) => setPatient({ ...p.patient, balance: p.balance, last_visit: null }))
      .catch(() => {})
  }, [patientId])

  useEffect(() => {
    call<Service[]>('services:list').then(setServices).catch(showError)
    call<string[]>('users:names').then(setStaffNames).catch(() => {})
  }, [tick])
  useEffect(() => {
    // Two branches picked quickly: only the last answer counts.
    let old = false
    call<ProductWithStock[]>('products:list', { branchId }).then((r) => !old && setProducts(r)).catch(showError)
    return () => {
      old = true
    }
  }, [tick, branchId])

  const subtotal = useMemo(() => lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0), [lines])
  const discountValue = Math.max(0, Number(discount) || 0)
  const disc = Math.round(Math.min(discountPct ? (subtotal * Math.min(discountValue, 100)) / 100 : discountValue, subtotal) * 100) / 100
  const total = Math.round((subtotal - disc) * 100) / 100

  // By default the patient pays in full; once the user types an amount we keep it.
  useEffect(() => {
    if (!paidTouched) setPaid(total)
  }, [total, paidTouched])

  // Sale currency: the main one by default. In another currency every price is typed in it: no exchange rate.
  const base = settings?.currency ?? 'EGP'
  const [currency, setCurrency] = useState(base)
  const foreign = currency !== base
  const startPrice = (p: number): number | '' => (foreign ? '' : p)
  const m = (n: number): string => money(n, currency)
  /** Amounts typed in one currency mean nothing in another: they are cleared, never carried over. */
  const changeCurrency = (c: string): void => {
    if (c === currency) return
    setCurrency(c)
    setLines((ls) => ls.map((l) => ({ ...l, unitPrice: c === base && l.basePrice != null ? l.basePrice : '' })))
    if (!discountPct) setDiscount(0)
    setPaidTouched(false)
  }

  const paidNum = Math.min(Number(paid) || 0, total)
  const remaining = Math.round((total - paidNum) * 100) / 100

  const addService = (s: Service): void =>
    setLines((l) => [...l, { key: keySeq++, kind: 'service', serviceId: s.id, description: s.name, qty: 1, unitPrice: startPrice(s.price), basePrice: s.price }])

  const addProduct = (p: ProductWithStock): void =>
    setLines((l) => {
      const existing = l.find((x) => x.kind === 'product' && x.productId === p.id)
      if (existing) return l.map((x) => (x === existing ? { ...x, qty: Math.round((Number(x.qty) + (p.usual_qty ?? 1)) * 100) / 100 } : x))
      return [...l, { key: keySeq++, kind: 'product', productId: p.id, description: p.name, qty: p.usual_qty ?? 1, unitPrice: startPrice(p.sell_price), basePrice: p.sell_price, unit: p.unit, stock: p.stock }]
    })

  const addCustom = (): void => setLines((l) => [...l, { key: keySeq++, kind: 'custom', description: '', qty: 1, unitPrice: foreign ? '' : 0 }])

  const update = (key: number, patch: Partial<Line>): void => setLines((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)))
  const remove = (key: number): void => setLines((l) => l.filter((x) => x.key !== key))

  const reset = (): void => {
    setLines([])
    setDiscount(0)
    setPaidTouched(false)
    setArea('')
    setNotes('')
    setDoctorNotes('')
    setFollowup(null)
    setResult(null)
    setPatientId(null)
    setPatient(undefined)
    setCurrency(base)
    call<ProductWithStock[]>('products:list', { branchId }).then(setProducts).catch(showError)
  }

  const submit = async (): Promise<void> => {
    if (!patientId) return
    setBusy(true)
    try {
      const r = await call<CreateInvoiceResult>('invoices:create', {
        patientId,
        branchId,
        items: lines.map(({ kind, serviceId, productId, description, qty, unitPrice }) => ({ kind, serviceId, productId, description, qty: Number(qty), unitPrice: Number(unitPrice) })),
        discount: disc,
        payment: { amount: paidNum, method },
        areaTreated: area,
        doctorNotes,
        notes,
        nextFollowup: followup,
        receiptLang: lang,
        emailDoctor,
        performedBy,
        currency: foreign ? currency : undefined
      })
      setResult(r)
      showOk(t('invoice.created', { number: docNo(r.number) }))
      if (r.receiptError) showError(new Error(t('invoice.receiptFailed', { error: codeText(r.receiptError) })))
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }

  // ---------- success screen: what to do next, in one click ----------
  if (result) {
    return (
      <Card withBorder maw={640} mx="auto" mt="xl" p="xl">
        <Stack align="center">
          <ThemeIcon size={52} radius="sm" color="dark" variant="light">
            <IconCircleCheck size={34} />
          </ThemeIcon>
          <Title order={3}>{t('invoice.created', { number: docNo(result.number) })}</Title>
          {patient && <Text c="dimmed">{patient.full_name}</Text>}
          <Group gap="xl">
            <Stack gap={0} align="center">
              <Text size="sm" c="dimmed">{t('invoice.total')}</Text>
              <Text fw={600} className="num">{m(total)}</Text>
            </Stack>
            <Stack gap={0} align="center">
              <Text size="sm" c="dimmed">{t('invoice.paidNow')}</Text>
              <Text fw={600} c="teal" className="num">{m(paidNum)}</Text>
            </Stack>
            <Stack gap={0} align="center">
              <Text size="sm" c="dimmed">{t('invoice.remaining')}</Text>
              <Text fw={600} c={remaining > 0 ? 'red' : undefined} className="num">{m(remaining)}</Text>
            </Stack>
          </Group>
          {result.receipt && (
            <Card withBorder w="100%">
              <Group justify="space-between">
                <Text fw={600}>{t('invoice.receiptReady')}</Text>
                <ReceiptActions receipt={result.receipt} />
              </Group>
              {emailDoctor && (
                <Text size="xs" c="dimmed" mt={6}>
                  ✉ {settings?.email.doctorEmail}
                </Text>
              )}
            </Card>
          )}
          <Group>
            <Button leftSection={<IconPlus size={18} />} onClick={reset}>
              {t('nav.newSale')}
            </Button>
            {patientId && can('patients') && (
              <Button variant="default" onClick={() => nav(`/patients/${patientId}`)}>
                {t('patients.openProfile')}
              </Button>
            )}
          </Group>
          {result.receipt && (
            <div style={{ width: '100%' }}>
              <ReceiptView receiptId={result.receipt.id} fit="width" />
            </div>
          )}
        </Stack>
      </Card>
    )
  }

  // Column headings shown above the item rows, aligned with the inputs below.
  const linesHeader = (
    <Group gap="xs" wrap="nowrap" px={2} className="sale-head">
      <Text size="xs" c="dimmed" fw={600} style={{ flex: 1 }}>
        {t('invoice.description')}
      </Text>
      <Text size="xs" c="dimmed" fw={600} w={100}>
        {t('common.qty')}
      </Text>
      <Text size="xs" c="dimmed" fw={600} w={130} component="div">
        <L k="invoice.unitPrice" />
      </Text>
      <Text size="xs" c="dimmed" fw={600} w={120} ta="end">
        {t('invoice.lineTotal')}
      </Text>
      <div style={{ width: 28 }} />
    </Group>
  )

  const lineRow = (l: Line): JSX.Element => {
    // As it is now, in the chosen branch.
    const stock = products.find((p) => p.id === l.productId)?.stock ?? l.stock
    const over = l.kind === 'product' && stock !== undefined && Number(l.qty) > stock
    // A typed price holds for this sale only; the default one is shown next to it, one tap away.
    const changed = !foreign && l.basePrice != null && l.unitPrice !== l.basePrice
    return (
      <Stack key={l.key} gap={3}>
      <Group gap="xs" wrap="nowrap" align="flex-start" className="sale-line">
        <TextInput
          className="sale-name"
          style={{ flex: 1 }}
          value={l.description}
          onChange={(e) => update(l.key, { description: e.currentTarget.value })}
          placeholder={t('invoice.description')}
          readOnly={l.kind === 'product'}
          error={over ? ' ' : undefined}
        />
        <NumberInput w={100} className="sale-num" label={t('common.qty')} aria-label={t('common.qty')} placeholder={t('common.qty')} value={l.qty} onChange={(v) => update(l.key, { qty: Number(v) || 0 })} min={0} decimalScale={2} rightSection={<Text size="xs" c="dimmed">{l.unit}</Text>} rightSectionWidth={l.unit ? 42 : undefined} error={over} />
        <NumberInput w={130} className="sale-num" label={<L k="invoice.unitPrice" />} aria-label={t('invoice.unitPrice')} placeholder={t('invoice.unitPrice')} value={l.unitPrice} onChange={(v) => update(l.key, { unitPrice: v === '' ? '' : Number(v) || 0 })} error={l.unitPrice === '' || undefined} min={0} decimalScale={2} thousandSeparator="," />
        <Text w={120} pt={8} ta="end" className="num sale-sum" fw={500}>
          {m((Number(l.qty) || 0) * (Number(l.unitPrice) || 0))}
        </Text>
        <ActionIcon className="sale-del" variant="subtle" color="red" mt={4} onClick={() => remove(l.key)}>
          <IconTrash size={16} />
        </ActionIcon>
      </Group>
      {/* Stock on a small line under the row, so the boxes stay aligned and the name is not cut off. */}
      {(l.kind === 'product' || changed || (foreign && l.basePrice != null)) && (
        <Group gap="xs" px={4} justify="space-between">
        <Text size="xs" c={over ? 'orange.8' : 'dimmed'}>
          {[
            l.kind === 'product' && t('invoice.inStock', { qty: fmtQty(stock ?? 0), unit: l.unit ?? '' }),
            foreign && l.basePrice != null && t('invoice.catalogPrice', { price: money(l.basePrice) })
          ].filter(Boolean).join(' · ')}
        </Text>
        {changed && (
          <Button type="button" size="compact-xs" variant="default" className="sale-default" leftSection={<IconReset size={12} />} onClick={() => update(l.key, { unitPrice: l.basePrice })}>
            {t('invoice.backToDefault', { price: money(l.basePrice!) })}
          </Button>
        )}
        </Group>
      )}
      </Stack>
    )
  }

  const canSubmit = !!patientId && lines.length > 0 && lines.every((l) => l.description && Number(l.qty) > 0 && l.unitPrice !== '')

  // Why Save can't be pressed yet, as its tooltip.
  const waitFor = !patientId
    ? t('invoice.choosePatient')
    : lines.length === 0
      ? t('invoice.noItems')
      : lines.some((l) => l.unitPrice === '')
        ? t('invoice.typePrices', { currency: currencyLabel(currency) })
        : null

  // Layout A (owner chose it, 2026-12-20): the patient on one line, the list takes the whole width and the free height,
  // the visit details are small chips under it, and the payment is one dark bar along the bottom (the same bar as
  // Settings and the pop-ups). Nothing on the page scrolls but the list.
  return (
    <form
      className="fill fits sale-a"
      onSubmit={(e) => {
        e.preventDefault()
        if (canSubmit) void submit()
      }}
    >
      <Title order={2} mb={12} className="page-title">
        {t('invoice.newTitle')}
      </Title>
      <Stack gap="sm" className="sale fill">
        {/* The patient, and the branch when there is more than one */}
        <Card withBorder py="sm">
          <Group wrap="nowrap" gap="sm" className="sale-who">
            <Text fw={600} className="sale-who-k">{t('invoice.patient')}</Text>
            <div style={{ flex: 1, minWidth: 0 }}>
              <PatientPicker
                aria-label={t('invoice.patient')}
                value={patientId}
                onChange={(id, p) => {
                  setPatientId(id)
                  setPatient(p)
                }}
              />
            </div>
            <Button variant="default" leftSection={<IconUserPlus size={16} />} onClick={() => setNewPatient(true)}>
              {t('patients.add')}
            </Button>
            {branches.many && (
              <Group gap={8} wrap="nowrap" className="sale-branch">
                <Text size="sm" c="dimmed">{t('branches.takeFrom')}</Text>
                <BranchSelect b={branches} value={branch} onChange={(v) => setBranch(v ?? 1)} w={180} />
              </Group>
            )}
          </Group>
          {patient && patient.balance.length > 0 && (
            <Alert mt="sm" py={6} color="orange" variant="light" icon={<IconInfoCircle size={18} />}>
              {t('patients.balance')}: <Amount a={patient.balance} />
            </Alert>
          )}
          {patient?.allergies && (
            <Alert mt="sm" py={6} color="red" variant="light" icon={<IconInfoCircle size={18} />}>
              {t('patients.allergies')}: {patient.allergies}
            </Alert>
          )}
        </Card>

        {/* What was done and used: one list; it takes the free space of the window. */}
        <Card withBorder className="fill sale-items">
          <Group gap="xs" mb="xs" wrap="wrap" className="sale-add">
            <Text fw={600} style={{ flex: '1 0 auto' }}>{t('invoice.items')}</Text>
            <AddPicker
              icon={<IconStethoscope size={16} />}
              placeholder={t('invoice.pickService')}
              options={services.map((sv) => ({ value: String(sv.id), label: sv.name, right: money(sv.price) }))}
              onPick={(id) => {
                const sv = services.find((x) => x.id === id)
                if (sv) addService(sv)
              }}
            />
            <AddPicker
              icon={<IconPackage size={16} />}
              placeholder={t('invoice.pickProduct')}
              options={products.map((p) => ({
                value: String(p.id),
                label: [p.name, p.brand].filter(Boolean).join(' · '),
                right: `${fmtQty(p.stock)} ${p.unit}`,
                warn: p.stock <= p.min_stock_alert,
                disabled: p.stock <= 0
              }))}
              onPick={(id) => {
                const p = products.find((x) => x.id === id)
                if (p) addProduct(p)
              }}
            />
            <Button variant="default" leftSection={<IconPlus size={14} />} onClick={addCustom}>
              {t('invoice.addCustom')}
            </Button>
          </Group>
          {isAdmin && servicesFound?.length === 0 && (
            <Text size="sm" c="dimmed" mb="xs">
              {t('invoice.noServicesHint')}{' '}
              <Anchor size="sm" onClick={() => nav('/inventory?tab=services')}>
                {t('invoice.goToServices')}
              </Anchor>
            </Text>
          )}
          {lines.length === 0 ? (
            <Empty icon={<IconCart size={30} strokeWidth={1.4} />} text={t('invoice.noItems')} />
          ) : (
            <Stack gap="xs" className="sale-lines">
              {linesHeader}
              {lines.map(lineRow)}
              <Text size="xs" c="dimmed" pt={4}>
                {t('invoice.priceHint')}
                {lines.some((l) => l.kind === 'product') && ' ' + t('invoice.autoBox')}
              </Text>
            </Stack>
          )}
          {/* The visit's details: optional, so small chips that open their field when needed. */}
          <Group gap={6} className="sale-details">
            <Text size="xs" c="dimmed" me={4}>{t('invoice.visitDetails')}</Text>
            <DetailChip label={t('invoice.areaTreated')} value={area}>
              <TextInput label={<L k="invoice.areaTreated" />} value={area} onChange={(e) => setArea(e.currentTarget.value)} data-autofocus />
            </DetailChip>
            <DetailChip label={t('invoice.nextFollowup')} value={followup} width="auto">
              {(close) => (
                <Stack gap={6}>
                  {/* The calendar itself (owner: no field that opens a second calendar); a day picked = done. */}
                  <DatePicker value={parseYmd(followup)} minDate={new Date()} onChange={(d) => { setFollowup(ymd(d as Date | null)); close() }} />
                  {followup && <Button size="compact-sm" variant="subtle" color="gray" onClick={() => { setFollowup(null); close() }}>{t('invoice.noFollowup')}</Button>}
                </Stack>
              )}
            </DetailChip>
            <DetailChip label={t('invoice.performedBy')} value={performedBy}>
              <Autocomplete label={<L k="invoice.performedBy" />} data={staffNames} value={performedBy} onChange={setPerformedBy} comboboxProps={{ withinPortal: false }} data-autofocus />
            </DetailChip>
            <DetailChip label={t('common.notes')} value={notes} width={340}>
              <Textarea label={<L k="common.notes" />} autosize minRows={3} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} data-autofocus />
            </DetailChip>
            <DetailChip label={t('invoice.doctorNotes')} value={doctorNotes} width={340}>
              <Textarea label={<L k="invoice.doctorNotes" />} autosize minRows={3} value={doctorNotes} onChange={(e) => setDoctorNotes(e.currentTarget.value)} data-autofocus />
            </DetailChip>
            <DetailChip label={t('invoice.receiptShort')} value={lang === 'ar' ? 'العربية' : 'English'} width={240}>
              <Text size="sm" fw={500} mb={6}>{t('invoice.receiptLang')}</Text>
              <SegmentedControl fullWidth value={lang} onChange={(v) => setLang(v as Lang)} data={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} />
            </DetailChip>
            {settings?.email.enabled && (
              <Checkbox size="xs" ms="xs" label={t('invoice.emailDoctor')} checked={emailDoctor} onChange={(e) => setEmailDoctor(e.currentTarget.checked)} />
            )}
          </Group>
        </Card>

        {/* The payment: one dark bar, always in view. */}
        <div className="changes-bar checkout" data-shown="" data-form="">
          <div className="co-total">
            <Group gap={6} wrap="nowrap" className="co-k">
              {t('invoice.total')}
              <Select
                w={74}
                size="xs"
                className="co-cur"
                aria-label={t('invoice.currency')}
                data={[...CURRENCIES]}
                value={currency}
                allowDeselect={false}
                onChange={(v) => changeCurrency(v ?? base)}
                comboboxProps={{ transitionProps: { duration: 0 } }}
              />
            </Group>
            <div className="co-big num">{m(total)}</div>
            <div className="co-under num">
              {disc > 0 && <span>{t('invoice.subtotal')} {m(subtotal)} · </span>}
              <span className="co-rest" data-due={lines.length > 0 && remaining > 0 ? '' : undefined}>{t('invoice.remaining')} {m(remaining)}</span>
            </div>
          </div>
          <div className="co-sep" />
          <div className="co-field">
            <div className="co-k">{t('invoice.discount')}</div>
            <NumberInput
              w={128}
              aria-label={t('invoice.discount')}
              value={discount}
              onChange={setDiscount}
              min={0}
              max={discountPct ? 100 : subtotal}
              decimalScale={2}
              thousandSeparator=","
              hideControls
              rightSectionWidth={76}
              rightSectionProps={{ className: 'in-field' }}
              rightSection={
                <SegmentedControl
                  size="xs"
                  className="unit-switch"
                  value={discountPct ? 'pct' : 'amt'}
                  onChange={(v) => {
                    setDiscountPct(v === 'pct')
                    setDiscount(0)
                  }}
                  data={[
                    { value: 'amt', label: currencyLabel(currency) },
                    { value: 'pct', label: '%' }
                  ]}
                />
              }
            />
          </div>
          <div className="co-field">
            <div className="co-k">{t('invoice.paidNow')}</div>
            <NumberInput
              w={136}
              aria-label={t('invoice.paidNow')}
              value={paid}
              onChange={(v) => {
                setPaid(v)
                setPaidTouched(true)
              }}
              min={0}
              max={total}
              decimalScale={2}
              thousandSeparator=","
              hideControls
              rightSectionWidth={52}
              rightSectionProps={{ className: 'in-field' }}
              rightSection={
                <Button size="compact-xs" variant="default" className="co-full" onClick={() => { setPaid(total); setPaidTouched(false) }}>
                  {t('invoice.full')}
                </Button>
              }
            />
          </div>
          <div className="co-field">
            <div className="co-k">{t('invoice.method')}</div>
            <Select
              w={112}
              aria-label={t('invoice.method')}
              data={METHODS.map((x) => ({ value: x, label: t(`invoice.methods.${x}`) }))}
              value={method}
              onChange={(v) => setMethod((v as PaymentMethod) ?? 'cash')}
              allowDeselect={false}
            />
          </div>
          <Tooltip label={waitFor} disabled={!waitFor}>
            <span className="co-save">
              <Button type="submit" className="cb-save" size="md" leftSection={<IconCheck size={16} />} loading={busy} disabled={!canSubmit}>
                <span className="co-long">{t('invoice.submit')}</span>
                <span className="co-short">{t('common.save')}</span>
              </Button>
            </span>
          </Tooltip>
        </div>
      </Stack>
      <PatientForm
        opened={newPatient}
        onClose={() => setNewPatient(false)}
        onSaved={(id) => {
          setPatientId(id)
          setPatient(undefined)
        }}
      />
    </form>
  )
}
