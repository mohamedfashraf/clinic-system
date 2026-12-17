import { docNo } from '@shared/numbers'
import { ampm } from '@shared/time'
import type { InvoiceDetail, Lang, Payment, Settings } from '@shared/types'
import { shortSite } from '../services/settings'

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
    rate: 'Exchange rate',
    issuedBy: 'Done by',
    payments: 'Payment History',
    void: 'VOID',
    statusPaid: 'Paid in full',
    statusDue: 'Balance due',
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
    rate: 'سعر الصرف',
    issuedBy: 'تمت بواسطة',
    payments: 'سجل المدفوعات',
    void: 'ملغاة',
    statusPaid: 'مدفوع بالكامل',
    statusDue: 'عليه متبقٍ',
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
  // Amounts in the sale's own currency; the patient's overall balance is per currency (never converted).
  const cur = invoice.currency || s.currency
  const m = (n: number): string => money(n, cur, d.lang)
  const foreign = cur !== s.currency
  // The patient also owes something on other invoices: show the whole balance.
  const otherDebt = d.detail.patientBalance.some((a) => a.currency !== cur || a.amount !== invoice.remaining)
  const dir = d.lang === 'ar' ? 'rtl' : 'ltr'
  const clinicName = d.lang === 'ar' && s.clinicNameAr ? s.clinicNameAr : s.clinicName
  const isLater = !!d.payment && payments.length > 0 && payments[0].id !== d.payment.id
  const receiptNo = d.payment && isLater ? `${docNo(invoice.number)}-${payments.findIndex((p) => p.id === d.payment!.id) + 1}` : docNo(invoice.number)

  const services = items.filter((i) => i.kind !== 'product')
  const products = items.filter((i) => i.kind === 'product')

  const rows = (list: typeof items, withLot: boolean): string =>
    list
      .map(
        (it, i) => `<tr>
          <td class="n">${i + 1}</td>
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
        <thead><tr><th class="n">#</th><th>${t.item}</th>${withLot ? `<th>${t.lot}</th>` : ''}<th>${t.qty}</th><th>${t.price}</th><th>${t.total}</th></tr></thead>
        <tbody>${rows(list, withLot)}</tbody>
      </table>`

  const paidNow = d.payment?.amount ?? 0
  const sumRow = (label: string, value: string, cls = ''): string => `<tr class="${cls}"><td>${label}</td><td class="num">${value}</td></tr>`

  const extra = [
    invoice.area_treated ? `<div><b>${t.area}:</b> ${esc(invoice.area_treated)}</div>` : '',
    invoice.next_followup ? `<div><b>${t.followup}:</b> ${esc(invoice.next_followup)}</div>` : '',
    invoice.notes ? `<div><b>${t.notes}:</b> ${esc(invoice.notes)}</div>` : '',
    foreign && invoice.rate > 0 ? `<div><b>${t.rate}:</b> <bdi>1 ${esc(cur)} = ${invoice.rate.toFixed(2)} ${esc(s.currency)}</bdi></div>` : ''
  ].join('')

  const history =
    payments.length > 1
      ? `<h3>${t.payments}</h3><table class="items small"><tbody>${payments
          .map(
            (p) =>
              `<tr><td>${esc(ampm(p.at.slice(0, 16), d.lang))}</td><td>${t.methods[p.method] ?? esc(p.method)}</td><td class="num">${m(p.amount)}</td></tr>`
          )
          .join('')}</tbody></table>`
      : ''

  const status =
    invoice.status === 'void'
      ? `<span class="pill void">${t.void}</span>`
      : invoice.remaining > 0
        ? `<span class="pill due">${t.statusDue}: ${m(invoice.remaining)}</span>`
        : `<span class="pill paid">${t.statusPaid}</span>`

  return `<!doctype html>
<html lang="${d.lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<style>
${d.fontsCss}
* { box-sizing: border-box; }
:root { --ink: #111111; --muted: #6b7280; --line: #e5e7eb; --soft: #f5f5f5; --green: #15803d; --red: #b91c1c; }
body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; color: var(--ink); font-size: 10.5px; line-height: 1.45; margin: 0; background: #fff; }
.page { padding: 2px; }
.top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 10px; border-bottom: 2px solid var(--ink); }
.brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.brand img { max-height: 46px; max-width: 110px; object-fit: contain; }
.brand h1 { margin: 0; font-size: 16px; font-weight: 700; }
.brand .sub { color: var(--muted); font-size: 9.5px; }
.doc { text-align: end; white-space: nowrap; }
.doc .title { font-size: 15px; font-weight: 700; letter-spacing: .3px; }
.doc .no { font-size: 11px; font-weight: 600; }
.doc .date { color: var(--muted); font-size: 9.5px; }
.party { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 10px 0 4px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 4px; }
.party .lbl { color: var(--muted); font-size: 9px; }
.party .name { font-size: 12.5px; font-weight: 700; }
.party .sub { color: var(--muted); font-size: 9.5px; }
.pill { display: inline-block; padding: 3px 10px; border-radius: 4px; font-weight: 700; font-size: 10px; white-space: nowrap; }
.pill.paid { color: var(--green); background: #ecfdf3; border: 1px solid #bbf7d0; }
.pill.due { color: var(--red); background: #fef2f2; border: 1px solid #fecaca; }
.pill.void { color: #fff; background: var(--red); }
h3 { font-size: 10px; font-weight: 700; margin: 12px 0 4px; color: var(--muted); letter-spacing: .4px; }
table { width: 100%; border-collapse: collapse; }
table.items th { background: var(--soft); color: var(--ink); font-weight: 600; font-size: 9.5px; padding: 5px 6px; text-align: start; border-bottom: 1px solid var(--line); }
table.items td { padding: 5px 6px; border-bottom: 1px solid var(--line); vertical-align: top; }
table.items th.n, table.items td.n { width: 18px; color: var(--muted); }
table.small td { padding: 3px 6px; font-size: 9.5px; }
.num { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
.lot { font-family: Consolas, monospace; font-size: 9.5px; color: #374151; }
.unit { color: var(--muted); font-size: 8.5px; }
.bottom { display: flex; gap: 16px; align-items: flex-start; margin-top: 10px; }
.notes { flex: 1; line-height: 1.7; font-size: 10px; }
.notes b { color: var(--muted); font-weight: 600; }
.sum { width: 56%; }
.sum td { padding: 3px 8px; }
.sum .total td { background: var(--ink); color: #fff; font-weight: 700; font-size: 12px; padding: 6px 8px; }
.sum .paid td { color: var(--green); font-weight: 700; }
.sum .due td { color: var(--red); font-weight: 700; }
.sum .muted td { color: var(--muted); font-size: 9.5px; }
footer { margin-top: 18px; padding-top: 6px; border-top: 1px solid var(--line); color: var(--muted); font-size: 9.5px; display: flex; justify-content: space-between; gap: 12px; }
</style>
</head>
<body><div class="page">
<header class="top">
  <div class="brand">
    ${s.clinicLogo ? `<img src="${esc(s.clinicLogo)}">` : ''}
    <div>
      <h1>${esc(clinicName)}</h1>
      <div class="sub">${[s.clinicAddress, s.clinicPhone, shortSite(s.clinicWebsite)].filter(Boolean).map((x) => `<bdi>${esc(x)}</bdi>`).join(' · ')}</div>
    </div>
  </div>
  <div class="doc">
    <div class="title">${receiptTitle(d.lang, isLater)}</div>
    <div class="no">${t.no}: <bdi>${esc(receiptNo)}</bdi>${isLater ? ` · ${t.invoiceNo}: <bdi>${docNo(invoice.number)}</bdi>` : ''}</div>
    <div class="date">${t.date}: <bdi>${esc(ampm((d.payment?.at ?? invoice.created_at).slice(0, 16), d.lang))}</bdi></div>
  </div>
</header>
<div class="party">
  <div>
    <div class="lbl">${t.patient}</div>
    <div class="name">${esc(patient.full_name)}</div>
    <div class="sub">${t.fileNo}: ${esc(patient.file_no ? docNo(patient.file_no) : '—')}${patient.phone ? ` · ${t.phone}: <bdi dir="ltr">${esc(patient.phone)}</bdi>` : ''}</div>
  </div>
  ${status}
</div>
${table(t.services, services, false)}
${table(t.products, products, true)}
<div class="bottom">
  <div class="notes">${extra}</div>
  <table class="sum">
    ${sumRow(t.subtotal, m(invoice.subtotal))}
    ${invoice.discount > 0 ? sumRow(t.discount, '- ' + m(invoice.discount)) : ''}
    ${sumRow(t.grandTotal, m(invoice.total), 'total')}
    ${sumRow(`${t.paidNow}${d.payment ? ` (${t.methods[d.payment.method] ?? esc(d.payment.method)})` : ''}`, d.payment ? m(paidNow) : t.noPayment, 'paid')}
    ${invoice.paid !== paidNow ? sumRow(t.totalPaid, m(invoice.paid)) : ''}
    ${sumRow(t.remaining, m(invoice.remaining), invoice.remaining > 0 ? 'due' : '')}
    ${otherDebt ? sumRow(t.balance, d.detail.patientBalance.map((a) => money(a.amount, a.currency, d.lang)).join(' + '), 'muted') : ''}
  </table>
</div>
${history}
<footer>
  <span>${t.issuedBy}: <bdi>${esc(d.issuedBy)}</bdi></span>
  <span>${esc(s.receiptFooter)}</span>
</footer>
</div></body></html>`
}


/** Short plain-text summary used in the email body and the WhatsApp message. */
export function receiptSummary(d: Omit<ReceiptData, 'fontsCss'>): string {
  const t = L[d.lang]
  const m = (n: number): string => money(n, d.detail.invoice.currency || d.settings.currency, d.lang)
  const { invoice, patient, items } = d.detail
  const lines = [
    `${receiptTitle(d.lang, false)} ${docNo(invoice.number)} — ${patient.full_name}`,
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
