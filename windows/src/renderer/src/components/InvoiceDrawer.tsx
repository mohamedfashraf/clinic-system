import { Amount } from './Amount'
import { pulse } from '../pulse'
import { InvoiceSkeleton, ReceiptSkeleton } from './Loading'
import { L } from './FieldLabel'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Divider,
  Drawer,
  Group,
  Menu,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  Tooltip
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { MessageCircle as IconBrandWhatsapp, Banknote as IconCash, Ellipsis as IconDots, Eye as IconEye, FileDown as IconFileTypePdf, Folder as IconFolder, Mail as IconMail, Save as IconDeviceFloppy, Plus as IconPlus, Ban as IconBan, Printer as IconPrinter } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { InvoiceDetail, Lang, PaymentMethod, Receipt } from '@shared/types'
import { call, showError, showOk } from '../api'
import { codeText, reasonText } from '../exceptions'
import { docNo, money, qty, short } from '../format'
import { useSession } from '../session'

export const METHODS: PaymentMethod[] = ['cash', 'card', 'transfer', 'wallet', 'other']

/** The receipt rendered inside the app (same template as the PDF), on a paper-like sheet. */
// Paper sizes at 96 dpi, with the same 0.4in margins used when printing the PDF.
const PAPER = { A5: { w: 559, h: 794 }, A4: { w: 794, h: 1123 } }

/**
 * The receipt drawn as a real sheet of paper (same template as the PDF), scaled to fit.
 * fit="page": the whole page fits the available height (used in the View dialog).
 * fit="width": fits the width; the page scrolls normally (used after saving a sale).
 */
export function ReceiptView({ receiptId, fit = 'width', maxHeight }: { receiptId: number; fit?: 'page' | 'width'; maxHeight?: number }): JSX.Element {
  const { settings } = useSession()
  const paper = PAPER[settings?.receiptPaper ?? 'A5']
  const [html, setHtml] = useState<string | null>(null)
  const [pageH, setPageH] = useState(520)
  const [boxW, setBoxW] = useState(0)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setHtml(null)
    call<string>('receipts:html', receiptId)
      .then((h) => setHtml(h.replace('</head>', '<style>html,body{overflow:hidden}body{padding:38px}</style></head>')))
      .catch(showError)
  }, [receiptId])

  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver((e) => setBoxW(e[0].contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  const byWidth = boxW ? (boxW - 32) / paper.w : 1
  const byHeight = maxHeight ? (maxHeight - 32) / pageH : Infinity
  const scale = Math.max(0.55, Math.min(1.4, byWidth, fit === 'page' ? byHeight : Infinity))

  return (
    <div ref={box} style={{ background: 'var(--mantine-color-gray-light)', padding: 16, borderRadius: "var(--mantine-radius-sm)", display: 'flex', justifyContent: 'center' }}>
      <div style={{ position: 'relative', width: paper.w * scale, height: pageH * scale, background: '#fff', boxShadow: '0 2px 12px rgba(0,0,0,.18)' }}>
        {!html && <ReceiptSkeleton />}
        {html && (
          <iframe
            title="receipt"
            srcDoc={html}
            sandbox="allow-same-origin"
            scrolling="no"
            onLoad={(e) => {
              const doc = e.currentTarget.contentDocument
              // Sheet is as tall as the receipt itself (not a mostly-empty full page), so text stays readable.
              if (doc) setPageH(Math.max(320, doc.body.scrollHeight))
            }}
            style={{ position: 'absolute', top: 0, left: 0, width: paper.w, height: pageH, border: 0, transform: `scale(${scale})`, transformOrigin: 'top left' }}
          />
        )}
      </div>
    </div>
  )
}

/** Buttons to view / open / email / WhatsApp one receipt. */
export function ReceiptActions({ receipt, onChange }: { receipt: Receipt; onChange?: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [viewing, setViewing] = useState(false)
  const run = (ch: string, ok?: string) => async () => {
    try {
      await call(ch, receipt.id)
      if (ok) showOk(ok)
      onChange?.()
    } catch (e) {
      showError(e)
      onChange?.()
    }
  }
  return (
    <Group gap={6} wrap="nowrap" className="receipt-actions">
      <Button size="xs" variant="default" aria-label={t('invoice.viewReceipt')} leftSection={<IconEye size={14} />} onClick={() => setViewing(true)}>
        {t('invoice.viewReceipt')}
      </Button>
      <Modal opened={viewing} onClose={() => setViewing(false)} size={Math.min(820, window.innerWidth - 60)} title={t('invoice.viewReceipt')} centered>
        <ReceiptView receiptId={receipt.id} fit="page" maxHeight={window.innerHeight - 190} />
        <Group justify="center" mt="sm" gap="xs">
          <Button size="xs" leftSection={<IconPrinter size={14} />} onClick={run('receipts:print')}>
            {t('common.print')}
          </Button>
          <Button size="xs" variant="default" leftSection={<IconFileTypePdf size={14} />} onClick={run('receipts:open')}>
            {t('invoice.openPdf')}
          </Button>
          <Button size="xs" variant="default" leftSection={<IconMail size={14} />} onClick={run('receipts:email', t('invoice.emailSent'))}>
            {t('invoice.sendEmail')}
          </Button>
          <Button size="xs" variant="default" leftSection={<IconBrandWhatsapp size={14} />} onClick={run('receipts:whatsapp', t('invoice.whatsappHint'))}>
            {t('invoice.sendWhatsapp')}
          </Button>
        </Group>
      </Modal>
      <Tooltip label={t('common.print')}>
        <ActionIcon variant="default" size="md" aria-label={t('common.print')} onClick={run('receipts:print')}>
          <IconPrinter size={16} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('invoice.sendWhatsapp')}>
        <ActionIcon variant="default" size="md" aria-label={t('invoice.sendWhatsapp')} onClick={run('receipts:whatsapp', t('invoice.whatsappHint'))}>
          <IconBrandWhatsapp size={16} />
        </ActionIcon>
      </Tooltip>
      <Menu position="bottom-end">
        <Menu.Target>
          <ActionIcon variant="subtle" size="md" aria-label={t('nav.more')}>
              <IconDots size={16} />
            </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconFileTypePdf size={14} />} onClick={run('receipts:open')}>
            {t('invoice.openPdf')}
          </Menu.Item>
          <Menu.Item leftSection={<IconMail size={14} />} onClick={run('receipts:email', t('invoice.emailSent'))}>
            {t('invoice.sendEmail')}
          </Menu.Item>
          {isAdmin && (
            <>
              <Menu.Divider />
              <Menu.Item leftSection={<IconFolder size={14} />} onClick={run('receipts:show')}>
                {t('invoice.showFolder')}
              </Menu.Item>
              <Menu.Item leftSection={<IconDeviceFloppy size={14} />} onClick={run('receipts:saveAs')}>
                {t('invoice.saveAs')}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
    </Group>
  )
}

function AddPayment({ d, onDone }: { d: InvoiceDetail; onDone: () => void }): JSX.Element {
  const { t, i18n } = useTranslation()
  const { settings } = useSession()
  const [amount, setAmount] = useState<number | string>(d.invoice.remaining)
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [lang, setLang] = useState<Lang>(settings?.receiptDefaultLang ?? (i18n.language as Lang))
  const [email, setEmail] = useState(!!settings?.email.enabled && !!settings?.email.autoSend)
  const [busy, setBusy] = useState(false)
  return (
    <Card withBorder bg="var(--mantine-color-teal-light)">
      <Stack gap="xs">
        <Group grow>
          <NumberInput label={<L k="invoice.paidNow" />} value={amount} onChange={setAmount} min={0} max={d.invoice.remaining} decimalScale={2} />
          <Select
            label={<L k="invoice.method" />}
            data={METHODS.map((m) => ({ value: m, label: t(`invoice.methods.${m}`) }))}
            value={method}
            onChange={(v) => setMethod((v as PaymentMethod) ?? 'cash')}
            allowDeselect={false}
          />
        </Group>
        <Group justify="space-between">
          <SegmentedControl size="xs" value={lang} onChange={(v) => setLang(v as Lang)} data={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} />
          {settings?.email.enabled && <Checkbox size="xs" label={<L k="invoice.emailDoctor" />} checked={email} onChange={(e) => setEmail(e.currentTarget.checked)} />}
          <Button
            size="xs"
            loading={busy}
            disabled={!Number(amount)}
            onClick={async () => {
              setBusy(true)
              try {
                const r = await call<{ receiptError?: string }>('invoices:addPayment', {
                  invoiceId: d.invoice.id,
                  amount: Number(amount),
                  method,
                  lang,
                  emailDoctor: email
                })
                showOk(t('invoice.paymentAdded'))
                pulse('payments')
                if (r.receiptError) showError(new Error(t('invoice.receiptFailed', { error: codeText(r.receiptError) })))
                onDone()
              } catch (e) {
                showError(e)
              } finally {
                setBusy(false)
              }
            }}
          >
            {t('common.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  )
}

export default function InvoiceDrawer({ invoiceId, onClose, onChanged }: { invoiceId: number | null; onClose: () => void; onChanged?: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin, can } = useSession()
  const [d, setD] = useState<InvoiceDetail | null>(null)
  const [paying, setPaying] = useState(false)

  const load = useCallback(() => {
    if (!invoiceId) return
    call<InvoiceDetail>('invoices:get', invoiceId).then(setD).catch(showError)
  }, [invoiceId])

  useEffect(() => {
    // Closing: keep the content (and width) until the panel is gone.
    if (!invoiceId) return
    setD((prev) => (prev?.invoice.id === invoiceId ? prev : null))
    setPaying(false)
    load()
  }, [load, invoiceId])

  const changed = (): void => {
    load()
    onChanged?.()
  }

  const generate = async (lang: Lang): Promise<void> => {
    try {
      await call('receipts:generate', { invoiceId, lang })
      showOk(t('invoice.receiptReady'))
      changed()
    } catch (e) {
      showError(e)
    }
  }

  const voidIt = (): void => {
    let reason = ''
    modals.openConfirmModal({
      title: t('invoice.voidInvoice'),
      children: (
        <Stack>
          <Text size="sm">{t('invoice.voidConfirm')}</Text>
          <Textarea label={<L k="invoice.voidReason" />} onChange={(e) => (reason = e.currentTarget.value)} data-autofocus />
        </Stack>
      ),
      labels: { confirm: t('invoice.voidInvoice'), cancel: t('common.cancel') },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await call('invoices:void', { id: invoiceId, reason })
          changed()
        } catch (e) {
          showError(e)
        }
      }
    })
  }

  const inv = d?.invoice
  return (
    <Drawer opened={!!invoiceId} onClose={onClose} size="xl" position="right" title={inv ? `${t('invoice.invoice')} ${docNo(inv.number)}` : ''}>
      {!d || !inv ? (
        <InvoiceSkeleton />
      ) : (
        <Stack>
          {inv.status === 'void' && (
            <Alert color="red" icon={<IconBan />} title={t('invoice.voided')}>
              {inv.void_reason}
            </Alert>
          )}
          <Group justify="space-between">
            <div>
              {can('patients') ? (
                <Anchor component={Link} to={`/patients/${d.patient.id}`} fw={600} size="lg" onClick={onClose}>
                  {d.patient.full_name}
                </Anchor>
              ) : (
                <Text fw={600} size="lg">{d.patient.full_name}</Text>
              )}
              <Text size="sm" c="dimmed">
                {inv.date} · {t('invoice.performedBy')}: {inv.performed_by ?? inv.created_by_name ?? '—'}
              </Text>
            </div>
            {inv.status === 'active' &&
              (inv.remaining > 0 ? (
                <Badge size="lg" color="red" variant="light">
                  {t('invoice.remaining')}: {money(inv.remaining, inv.currency)}
                </Badge>
              ) : (
                <Badge size="lg" color="teal" variant="light">
                  {t('invoice.payFull')}
                </Badge>
              ))}
          </Group>

          <Table withTableBorder>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('invoice.description')}</Table.Th>
                <Table.Th>{t('invoice.lot')}</Table.Th>
                <Table.Th>{t('common.qty')}</Table.Th>
                <Table.Th>{t('invoice.unitPrice')}</Table.Th>
                <Table.Th>{t('invoice.lineTotal')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {d.items.map((it) => (
                <Table.Tr key={it.id}>
                  <Table.Td>{it.description}</Table.Td>
                  <Table.Td className="ltr">{it.lot_number ?? ''}</Table.Td>
                  <Table.Td className="num">
                    {qty(it.qty)} {it.unit ?? ''}
                  </Table.Td>
                  <Table.Td className="num">{money(it.unit_price, inv.currency)}</Table.Td>
                  <Table.Td className="num">{money(it.line_total, inv.currency)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>

          <Card withBorder>
            <Stack gap={4}>
              <Group justify="space-between"><Text>{t('invoice.subtotal')}</Text><Text className="num">{money(inv.subtotal, inv.currency)}</Text></Group>
              {inv.discount > 0 && <Group justify="space-between"><Text>{t('invoice.discount')}</Text><Text className="num">- {money(inv.discount, inv.currency)}</Text></Group>}
              <Group justify="space-between"><Text fw={600}>{t('invoice.total')}</Text><Text fw={600} className="num">{money(inv.total, inv.currency)}</Text></Group>
              <Group justify="space-between"><Text c="teal">{t('invoice.paid')}</Text><Text c="teal" className="num">{money(inv.paid, inv.currency)}</Text></Group>
              <Group justify="space-between"><Text c={inv.remaining > 0 ? 'red' : undefined}>{t('invoice.remaining')}</Text><Text className="num" c={inv.remaining > 0 ? 'red' : undefined}>{money(inv.remaining, inv.currency)}</Text></Group>
              <Divider my={4} />
              <Group justify="space-between"><Text size="sm" c="dimmed">{t('patients.balance')}</Text><Text size="sm" className="num"><Amount a={d.patientBalance} /></Text></Group>
            </Stack>
          </Card>

          {(inv.area_treated || inv.doctor_notes || inv.next_followup || inv.notes) && (
            <Card withBorder>
              {inv.area_treated && <Text size="sm"><b>{t('invoice.areaTreated')}:</b> {inv.area_treated}</Text>}
              {inv.next_followup && <Text size="sm"><b>{t('invoice.nextFollowup')}:</b> {inv.next_followup}</Text>}
              {inv.notes && <Text size="sm"><b>{t('common.notes')}:</b> {inv.notes}</Text>}
              {inv.doctor_notes && <Text size="sm" c="dimmed"><b>{t('invoice.doctorNotes')}:</b> {inv.doctor_notes}</Text>}
            </Card>
          )}

          <Text fw={600}>{t('invoice.payments')}</Text>
          {d.payments.length === 0 ? (
            <Text size="sm" c="dimmed">{t('common.none')}</Text>
          ) : (
            <Table data-pulse="payments">
              <Table.Tbody>
                {d.payments.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td className="num">{short(p.at)}</Table.Td>
                    <Table.Td>{t(`invoice.methods.${p.method}`)}</Table.Td>
                    <Table.Td className="num">{money(p.amount, inv.currency)}</Table.Td>
                    <Table.Td c="dimmed">{p.user_name}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          {inv.status === 'active' && inv.remaining > 0 && !paying && (
            <Button variant="default" leftSection={<IconCash size={16} />} onClick={() => setPaying(true)}>
              {t('invoice.addPayment')}
            </Button>
          )}
          {paying && <AddPayment d={d} onDone={() => { setPaying(false); changed() }} />}

          <Group justify="space-between" mt="sm">
            <Text fw={600}>{t('invoice.receipts')}</Text>
            <Menu>
              <Menu.Target>
                <Button size="xs" variant="light" leftSection={<IconPlus size={14} />}>
                  {t('invoice.generate')}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => void generate('ar')}>العربية</Menu.Item>
                <Menu.Item onClick={() => void generate('en')}>English</Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
          {d.receipts.map((r) => (
            <Card key={r.id} withBorder padding="xs">
              <Group justify="space-between" wrap="nowrap">
                <div>
                  <Text size="sm">
                    {short(r.created_at)} · {r.lang === 'ar' ? 'العربية' : 'English'}
                    {r.payment_id && d.payments[0]?.id !== r.payment_id ? ` · ${t('invoice.addPayment')}` : ''}
                  </Text>
                  {r.emailed_at && <Badge size="xs" color="teal" variant="light">{t('invoice.emailed')} {short(r.emailed_at)}</Badge>}
                  {r.email_error && !r.emailed_at && <Text size="xs" c="red" lineClamp={1}>{reasonText(r.email_error)}</Text>}
                </div>
                <ReceiptActions receipt={r} onChange={load} />
              </Group>
            </Card>
          ))}

          {isAdmin && inv.status === 'active' && (
            <Button mt="lg" variant="subtle" color="red" leftSection={<IconBan size={16} />} onClick={voidIt}>
              {t('invoice.voidInvoice')}
            </Button>
          )}
        </Stack>
      )}
    </Drawer>
  )
}
