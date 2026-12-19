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
  Select,
  Stack,
  Text,
  Textarea,
  Autocomplete,
  TextInput,
  ThemeIcon,
  Title
} from '@mantine/core'
import { DateInput } from '@mantine/dates'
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
import { ReceiptPrinter } from '../components/ReceiptPrinter'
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

  return (
    <form
      className="fill"
      onSubmit={(e) => {
        e.preventDefault()
        if (canSubmit) void submit()
      }}
    >
      <Title order={2} mb={12} className="page-title">
        {t('invoice.newTitle')}
      </Title>
      <Grid gutter="sm" className="sale fill">
        <Grid.Col span={{ base: 12, md: 8 }}>
          <Stack gap="sm" h="100%">
            {/* 1. Patient */}
            <Card withBorder>
              <Group align="flex-end" wrap="nowrap">
                <div style={{ flex: 1 }}>
                  <PatientPicker
                    label={t('invoice.patient')}
                    value={patientId}
                    onChange={(id, p) => {
                      setPatientId(id)
                      setPatient(p)
                    }}
                  />
                </div>
                <Button variant="light" leftSection={<IconUserPlus size={16} />} onClick={() => setNewPatient(true)}>
                  {t('patients.add')}
                </Button>
              </Group>
              {patient && patient.balance.length > 0 && (
                <Alert mt="sm" color="orange" variant="light" icon={<IconInfoCircle size={18} />}>
                  {t('patients.balance')}: <Amount a={patient.balance} />
                </Alert>
              )}
              {patient?.allergies && (
                <Alert mt="sm" color="red" variant="light" icon={<IconInfoCircle size={18} />}>
                  {t('patients.allergies')}: {patient.allergies}
                </Alert>
              )}
            </Card>

            {/* What was done and used: one list; it takes the free space of the window. */}
            <Card withBorder className="fill">
              <Group justify="space-between" mb="xs" gap="xs">
                <Text fw={600}>{t('invoice.items')}</Text>
                {branches.many && (
                  <Group gap={8} wrap="nowrap">
                    <Text size="xs" c="dimmed">{t('branches.takeFrom')}</Text>
                    <BranchSelect b={branches} value={branch} onChange={(v) => setBranch(v ?? 1)} w={190} />
                  </Group>
                )}
              </Group>
              <Group gap="xs">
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
                <Text size="sm" c="dimmed" mt="xs">
                  {t('invoice.noServicesHint')}{' '}
                  <Anchor size="sm" onClick={() => nav('/inventory?tab=services')}>
                    {t('invoice.goToServices')}
                  </Anchor>
                </Text>
              )}
              {lines.length === 0 ? (
                <Empty icon={<IconCart size={30} strokeWidth={1.4} />} text={t('invoice.noItems')} />
              ) : (
                <Stack gap="xs" mt="sm" className="sale-lines">
                  {linesHeader}
                  {lines.map(lineRow)}
                </Stack>
              )}
              {lines.length > 0 && (
                <Text size="xs" c="dimmed" mt="auto" pt="sm">
                  {t('invoice.priceHint')}
                  {lines.some((l) => l.kind === 'product') && ' ' + t('invoice.autoBox')}
                </Text>
              )}
            </Card>

            {/* Clinical notes (optional) */}
            <Card withBorder>
              <Grid>
                <Grid.Col span={6}>
                  <TextInput label={<L k="invoice.areaTreated" />} value={area} onChange={(e) => setArea(e.currentTarget.value)} />
                </Grid.Col>
                <Grid.Col span={6}>
                  <DateInput
                    label={<L k="invoice.nextFollowup" />}
                    value={parseYmd(followup)}
                    onChange={(d) => setFollowup(ymd(d as Date | null))}
                    valueFormat="YYYY-MM-DD"
                    clearable
                    minDate={new Date()}
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 12, sm: 6 }}>
                  <Textarea label={<L k="common.notes" />} autosize minRows={2} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
                </Grid.Col>
                <Grid.Col span={{ base: 12, sm: 6 }}>
                  <Textarea label={<L k="invoice.doctorNotes" />} autosize minRows={2} value={doctorNotes} onChange={(e) => setDoctorNotes(e.currentTarget.value)} />
                </Grid.Col>
              </Grid>
            </Card>
          </Stack>
        </Grid.Col>

        {/* Summary + payment, always visible */}
        <Grid.Col span={{ base: 12, md: 4 }}>
          <Card withBorder className="total">
            <Stack gap="sm" className="fill">
              <Group justify="space-between" wrap="nowrap">
                <Text fw={600} size="lg">
                  {t('invoice.payment')}
                </Text>
                <Select
                  w={100}
                  size="xs"
                  aria-label={t('invoice.currency')}
                  data={[...CURRENCIES]}
                  value={currency}
                  allowDeselect={false}
                  onChange={(v) => changeCurrency(v ?? base)}
                  comboboxProps={{ transitionProps: { duration: 0 } }}
                />
              </Group>
              <Group justify="space-between">
                <Text>{t('invoice.subtotal')}</Text>
                <Text className="num">{m(subtotal)}</Text>
              </Group>
              <NumberInput
                label={<L k="invoice.discount" />}
                value={discount}
                onChange={setDiscount}
                min={0}
                max={discountPct ? 100 : subtotal}
                decimalScale={2}
                thousandSeparator=","
                hideControls
                description={discountPct && disc > 0 ? `= ${m(disc)}` : undefined}
                rightSectionWidth={96}
                rightSectionProps={{ className: 'in-field' }}
                rightSection={
                  <SegmentedControl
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
              <Divider />
              <Group justify="space-between">
                <Text fw={600} size="lg">{t('invoice.total')}</Text>
                <Text fw={600} size="lg" className="num">{m(total)}</Text>
              </Group>
              <NumberInput
                label={<L k="invoice.paidNow" />}
                value={paid}
                onChange={(v) => {
                  setPaid(v)
                  setPaidTouched(true)
                }}
                min={0}
                max={total}
                decimalScale={2}
                thousandSeparator=","
                rightSectionWidth={110}
                rightSectionProps={{ className: 'in-field' }}
                rightSection={
                  <Button h={28} px={10} fz="xs" variant="default" onClick={() => { setPaid(total); setPaidTouched(false) }}>
                    {t('invoice.payFull')}
                  </Button>
                }
              />
              <Select
                label={<L k="invoice.method" />}
                data={METHODS.map((m) => ({ value: m, label: t(`invoice.methods.${m}`) }))}
                value={method}
                onChange={(v) => setMethod((v as PaymentMethod) ?? 'cash')}
                allowDeselect={false}
              />
              <Group justify="space-between">
                <Text c={lines.length === 0 ? 'dimmed' : remaining > 0 ? 'red' : 'teal'}>{t('invoice.remaining')}</Text>
                <Badge size="lg" variant="light" color={lines.length === 0 ? 'gray' : remaining > 0 ? 'red' : 'teal'} className="num">
                  {m(remaining)}
                </Badge>
              </Group>
              <Divider />
              <Autocomplete
                label={<L k="invoice.performedBy" />}
                data={staffNames}
                value={performedBy}
                onChange={setPerformedBy}
                comboboxProps={{ withinPortal: true }}
              />
              <div>
                <Text size="sm" fw={500} mb={4}>
                  {t('invoice.receiptLang')}
                </Text>
                <SegmentedControl fullWidth value={lang} onChange={(v) => setLang(v as Lang)} data={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} />
              </div>
              {settings?.email.enabled && (
                <Checkbox label={<L k="invoice.emailDoctor" />} checked={emailDoctor} onChange={(e) => setEmailDoctor(e.currentTarget.checked)} />
              )}
              <Box mt="auto" />
              {patientId && lines.some((l) => l.unitPrice === '') && <Text size="xs" c="dimmed" ta="center">{t('invoice.typePrices', { currency: currencyLabel(currency) })}</Text>}
              {!patientId && <Text size="xs" c="dimmed" ta="center">{t('invoice.choosePatient')}</Text>}
              {patientId && lines.length === 0 && <Text size="xs" c="dimmed" ta="center">{t('invoice.noItems')}</Text>}
              <ReceiptPrinter label={t('invoice.submit')} busyLabel={t('invoice.printing')} amount={m(total)} totalLabel={t('common.total')} moreLabel={(n) => t('invoice.moreItems', { n })} items={lines.map((l) => ({ name: l.description || '—', amount: l.unitPrice === '' ? '—' : m((Number(l.qty) || 0) * Number(l.unitPrice)) }))} busy={busy} disabled={!canSubmit} />
            </Stack>
          </Card>
        </Grid.Col>
      </Grid>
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
