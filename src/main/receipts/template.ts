import type { InvoiceDetail, Lang, Payment, Settings } from '@shared/types'

const L = {
  en: {
    receipt: 'Receipt',
    paymentReceipt: 'Payment Receipt',
    no: 'Receipt No.',
    invoiceNo: 'Invoice No.',
    date: 'Date',
    patient: 'Patient',
    fileNo: 'File No.',
    phone: 'Phone',
    services: 'Services / Procedures',
    products: 'Products Used',
    item: 'Item',
    lot: 'Lot',
    qty: 'Qty',
    price: 'Unit Price',
    total: 'Total',
    subtotal: 'Subtotal',
    discount: 'Discount',
    grandTotal: 'Invoice Total',
    paidNow: 'Paid Now',
    totalPaid: 'Total Paid',
    remaining: 'Remaining (this invoice)',
    balance: 'Patient Total Balance',
    method: 'Payment Method',
    area: 'Area Treated',
    followup: 'Next Follow-up',
    notes: 'Notes',
    issuedBy: 'Done by',
    payments: 'Payment History',
    void: 'VOID',
    noPayment: 'No payment',
    methods: { cash: 'Cash', card: 'Card', transfer: 'Bank Transfer', wallet: 'Mobile Wallet', other: 'Other' }
  },
  ar: {
    receipt: 'إيصال',
    paymentReceipt: 'إيصال سداد',
    no: 'رقم الإيصال',
    invoiceNo: 'رقم الفاتورة',
    date: 'التاريخ',
    patient: 'المريض',
    fileNo: 'رقم الملف',
    phone: 'الهاتف',
    services: 'الخدمات / الإجراءات',
    products: 'المنتجات المستخدمة',
    item: 'البند',
    lot: 'التشغيلة',
    qty: 'الكمية',
    price: 'سعر الوحدة',
    total: 'الإجمالي',
    subtotal: 'المجموع',
    discount: 'الخصم',
    grandTotal: 'إجمالي الفاتورة',
    paidNow: 'المدفوع الآن',
    totalPaid: 'إجمالي المدفوع',
    remaining: 'المتبقي (هذه الفاتورة)',
    balance: 'إجمالي رصيد المريض',
    method: 'طريقة الدفع',
    area: 'المنطقة المعالجة',
    followup: 'موعد المتابعة',
    notes: 'ملاحظات',
    issuedBy: 'تمت بواسطة',
    payments: 'سجل المدفوعات',
    void: 'ملغاة',
    noPayment: 'لا يوجد دفع',
    methods: { cash: 'نقدي', card: 'بطاقة', transfer: 'تحويل بنكي', wallet: 'محفظة إلكترونية', other: 'أخرى' }
  }
}

const AR_CURRENCY: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', AED: 'د.إ', KWD: 'د.ك', QAR: 'ر.ق', JOD: 'د.أ', USD: '$', EUR: '€' }

export function money(n: number, currency: string, lang: Lang): string {
  const v = (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const c = lang === 'ar' ? (AR_CURRENCY[currency] ?? currency) : currency
  return `${v} ${c}`
}

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

function qtyStr(q: number): string {
  return Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0+$/, '')
}

export interface ReceiptData {
  detail: InvoiceDetail
  settings: Settings
  lang: Lang
  /** The payment this receipt is for (first payment, or a later one). */
  payment: Payment | null
  issuedBy: string
  fontsCss: string
}

export function receiptTitle(lang: Lang, isLaterPayment: boolean): string {
  return isLaterPayment ? L[lang].paymentReceipt : L[lang].receipt
}

export function receiptHtml(d: ReceiptData): string {
  const t = L[d.lang]
  const { invoice, patient, items, payments } = d.detail
  const s = d.settings
  const cur = s.currency
  const m = (n: number): string => money(n, cur, d.lang)
  const dir = d.lang === 'ar' ? 'rtl' : 'ltr'
  const clinicName = d.lang === 'ar' && s.clinicNameAr ? s.clinicNameAr : s.clinicName
  const isLater = !!d.payment && payments.length > 0 && payments[0].id !== d.payment.id
  const receiptNo = d.payment && isLater ? `${invoice.number}-${payments.findIndex((p) => p.id === d.payment!.id) + 1}` : String(invoice.number)

  const services = items.filter((i) => i.kind !== 'product')
  const products = items.filter((i) => i.kind === 'product')

  const rows = (list: typeof items, withLot: boolean): string =>
    list
      .map(
        (it, i) => `<tr>
          <td class="num">${i + 1}</td>
          <td>${esc(it.description)}</td>
          ${withLot ? `<td class="lot">${esc(it.lot_number ?? '—')}</td>` : ''}
          <td class="num">${qtyStr(it.qty)}${it.unit ? ` <span class="unit">${esc(it.unit)}</span>` : ''}</td>
          <td class="num">${m(it.unit_price)}</td>
          <td class="num">${m(it.line_total)}</td>
        </tr>`
      )
      .join('')

  const table = (title: string, list: typeof items, withLot: boolean): string =>
    list.length === 0
      ? ''
      : `<h3>${title}</h3>
      <table class="items">
        <thead><tr><th>#</th><th>${t.item}</th>${withLot ? `<th>${t.lot}</th>` : ''}<th>${t.qty}</th><th>${t.price}</th><th>${t.total}</th></tr></thead>
        <tbody>${rows(list, withLot)}</tbody>
      </table>`

  const paidNow = d.payment?.amount ?? 0
  const sumRow = (label: string, value: string, cls = ''): string => `<tr class="${cls}"><td>${label}</td><td class="num">${value}</td></tr>`

  const extra = [
    invoice.area_treated ? `<div><b>${t.area}:</b> ${esc(invoice.area_treated)}</div>` : '',
    invoice.next_followup ? `<div><b>${t.followup}:</b> ${esc(invoice.next_followup)}</div>` : '',
    invoice.notes ? `<div><b>${t.notes}:</b> ${esc(invoice.notes)}</div>` : ''
  ].join('')

  const history =
    payments.length > 1
      ? `<h3>${t.payments}</h3><table class="items small"><tbody>${payments
          .map(
            (p) =>
              `<tr><td>${esc(p.at.slice(0, 16))}</td><td>${t.methods[p.method] ?? esc(p.method)}</td><td class="num">${m(p.amount)}</td></tr>`
          )
          .join('')}</tbody></table>`
      : ''

  return `<!doctype html>
<html lang="${d.lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<style>
${d.fontsCss}
* { box-sizing: border-box; }
body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; color: #1f2933; font-size: 11px; margin: 0; }
.page { padding: 4px 2px; }
header { display: flex; align-items: center; gap: 12px; border-bottom: 3px solid #111111; padding-bottom: 8px; }
header img { max-height: 56px; max-width: 120px; object-fit: contain; }
header .clinic { flex: 1; }
header h1 { margin: 0; font-size: 18px; color: #111111; }
header .sub { color: #52606d; font-size: 10px; }
.title { text-align: center; margin: 10px 0 6px; }
.title h2 { margin: 0; font-size: 16px; letter-spacing: .5px; }
.void { color: #c92a2a; font-weight: 700; font-size: 14px; border: 2px solid #c92a2a; display: inline-block; padding: 0 10px; margin-top: 4px; }
.meta { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 16px; background: #f1f5f9; border-radius: 6px; padding: 8px 10px; }
.meta b { color: #334e68; }
h3 { font-size: 12px; margin: 12px 0 4px; color: #111111; }
table { width: 100%; border-collapse: collapse; }
table.items th { background: #111111; color: #fff; font-weight: 600; padding: 4px 6px; text-align: start; }
table.items td { padding: 4px 6px; border-bottom: 1px solid #e4e7eb; }
table.items tr:nth-child(even) td { background: #f8fafc; }
table.small td { padding: 2px 6px; font-size: 10px; }
.num { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
.lot { font-family: Consolas, monospace; font-size: 10px; }
.unit { color: #7b8794; font-size: 9px; }
.summary { margin-top: 10px; display: flex; justify-content: flex-end; }
.summary table { width: 62%; }
.summary td { padding: 3px 6px; }
.summary .total td { border-top: 2px solid #1f2933; font-weight: 700; font-size: 12px; }
.summary .paid td { color: #2b8a3e; font-weight: 700; font-size: 12px; background: #f1f3f5; }
.summary .due td { color: #c92a2a; font-weight: 700; }
.extra { margin-top: 10px; line-height: 1.7; }
footer { margin-top: 16px; border-top: 1px dashed #9aa5b1; padding-top: 6px; color: #52606d; font-size: 10px; display: flex; justify-content: space-between; }
</style>
</head>
<body><div class="page">
<header>
  ${s.clinicLogo ? `<img src="${esc(s.clinicLogo)}">` : ''}
  <div class="clinic">
    <h1>${esc(clinicName)}</h1>
    <div class="sub">${esc(s.clinicAddress)}${s.clinicAddress && s.clinicPhone ? ' • ' : ''}${esc(s.clinicPhone)}</div>
  </div>
</header>
<div class="title">
  <h2>${receiptTitle(d.lang, isLater)}</h2>
  ${invoice.status === 'void' ? `<div class="void">${t.void}</div>` : ''}
</div>
<div class="meta">
  <div><b>${t.no}:</b> ${esc(receiptNo)}</div>
  <div><b>${t.date}:</b> ${esc((d.payment?.at ?? invoice.created_at).slice(0, 16))}</div>
  <div><b>${t.patient}:</b> ${esc(patient.full_name)}</div>
  <div><b>${t.fileNo}:</b> ${esc(patient.file_no ?? '—')}</div>
  ${patient.phone ? `<div><b>${t.phone}:</b> <span dir="ltr">${esc(patient.phone)}</span></div>` : ''}
  ${isLater ? `<div><b>${t.invoiceNo}:</b> ${invoice.number}</div>` : ''}
</div>
${table(t.services, services, false)}
${table(t.products, products, true)}
<div class="summary"><table>
  ${sumRow(t.subtotal, m(invoice.subtotal))}
  ${invoice.discount > 0 ? sumRow(t.discount, '- ' + m(invoice.discount)) : ''}
  ${sumRow(t.grandTotal, m(invoice.total), 'total')}
  ${sumRow(`${t.paidNow}${d.payment ? ` (${t.methods[d.payment.method] ?? esc(d.payment.method)})` : ''}`, d.payment ? m(paidNow) : t.noPayment, 'paid')}
  ${sumRow(t.totalPaid, m(invoice.paid))}
  ${sumRow(t.remaining, m(invoice.remaining), invoice.remaining > 0 ? 'due' : '')}
  ${sumRow(t.balance, m(d.detail.patientBalance), d.detail.patientBalance > 0 ? 'due' : '')}
</table></div>
${history}
${extra ? `<div class="extra">${extra}</div>` : ''}
<footer>
  <span>${t.issuedBy}: <bdi>${esc(d.issuedBy)}</bdi></span>
  <span>${esc(s.receiptFooter)}</span>
</footer>
</div></body></html>`
}

/** Short plain-text summary used in the email body and the WhatsApp message. */
export function receiptSummary(d: Omit<ReceiptData, 'fontsCss'>): string {
  const t = L[d.lang]
  const m = (n: number): string => money(n, d.settings.currency, d.lang)
  const { invoice, patient, items } = d.detail
  const lines = [
    `${receiptTitle(d.lang, false)} #${invoice.number} — ${patient.full_name}`,
    `${t.date}: ${invoice.date}`,
    '',
    ...items.map((i) => `• ${i.description}${i.kind === 'product' ? ` × ${qtyStr(i.qty)} ${i.unit ?? ''}` : ''} = ${m(i.line_total)}`),
    '',
    `${t.grandTotal}: ${m(invoice.total)}`,
    `${t.paidNow}: ${d.payment ? m(d.payment.amount) : t.noPayment}`,
    `${t.remaining}: ${m(invoice.remaining)}`
  ]
  return lines.join('\n')
}
