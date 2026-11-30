import { docNo } from '@shared/numbers'
import { ID } from '../ids'
import { BrowserWindow } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, join } from 'path'
import { randomUUID } from 'crypto'
import type { Lang, Payment, Receipt, SessionUser } from '@shared/types'
import type { DB } from '../db'
import { assert } from '../errors'
import { resourcePath } from '../paths'
import { nowLocal, safeFileName } from '../util'
import { getInvoiceDetail } from '../services/invoices'
import { getSettings } from '../services/settings'
import { receiptHtml } from './template'

let fontsCss: string | null = null
function getFontsCss(): string {
  if (fontsCss) return fontsCss
  const face = (file: string, weight: number, range: string): string => {
    try {
      const b64 = readFileSync(resourcePath('fonts', file)).toString('base64')
      return `@font-face{font-family:'Cairo';font-weight:${weight};src:url(data:font/woff2;base64,${b64}) format('woff2');unicode-range:${range};}`
    } catch {
      return ''
    }
  }
  const ar = 'U+0600-06FF,U+0750-077F,U+0870-089F,U+08A0-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FEFF'
  const la = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
  fontsCss = [
    face('cairo-arabic-400-normal.woff2', 400, ar),
    face('cairo-arabic-700-normal.woff2', 700, ar),
    face('cairo-latin-400-normal.woff2', 400, la),
    face('cairo-latin-700-normal.woff2', 700, la)
  ].join('\n')
  return fontsCss
}

async function withHiddenWindow<T>(html: string, fn: (win: BrowserWindow) => Promise<T>): Promise<T> {
  const tmp = join(tmpdir(), `cm-${randomUUID()}.html`)
  writeFileSync(tmp, html, 'utf8')
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    await win.loadFile(tmp)
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
    return await fn(win)
  } finally {
    win.destroy()
    try {
      unlinkSync(tmp)
    } catch {
      /* ignore */
    }
  }
}

/** Render HTML to a PDF buffer in a hidden, sandboxed window. */
export function htmlToPdf(html: string, pageSize: 'A4' | 'A5' = 'A5'): Promise<Buffer> {
  return withHiddenWindow(html, (win) =>
    win.webContents.printToPDF({ pageSize, printBackground: true, margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } })
  )
}

/**
 * Print an HTML page. Shows the Windows print dialog, or prints straight to `deviceName`
 * when `silent` is on (one-click receipt printing). Also used for the recovery code,
 * so it is never saved to disk as a file.
 */
export function printHtml(html: string, opts: { silent?: boolean; deviceName?: string; pageSize?: 'A4' | 'A5' } = {}): Promise<void> {
  return withHiddenWindow(
    html,
    (win) =>
      new Promise<void>((resolve, reject) =>
        win.webContents.print(
          {
            printBackground: true,
            silent: !!opts.silent && !!opts.deviceName,
            deviceName: opts.deviceName || undefined,
            pageSize: opts.pageSize
          },
          (ok, reason) => (ok || reason === 'cancelled' ? resolve() : reject(new Error(reason)))
        )
      )
  )
}

export function fontsCssForPrint(): string {
  return getFontsCss()
}

async function renderReceipt(db: DB, invoiceId: number, lang: Lang, payment: Payment | null, issuedBy: string): Promise<Buffer> {
  const detail = getInvoiceDetail(db, invoiceId)
  const settings = getSettings(db)
  const html = receiptHtml({ detail, settings, lang, payment, issuedBy: detail.invoice.performed_by ?? detail.invoice.created_by_name ?? issuedBy, fontsCss: getFontsCss() })
  return htmlToPdf(html, settings.receiptPaper)
}

/** The receipt's PDF. If someone deleted the file it is made again from the database (same content, same place). */
export async function ensureReceiptFile(db: DB, receiptId: number): Promise<string> {
  const r = db.prepare('SELECT * FROM receipts WHERE id = ?').get(receiptId) as Receipt | undefined
  assert(r, 'receipt_not_found')
  if (r.file_path && existsSync(r.file_path)) return r.file_path
  if (!r.file_path) {
    // Made on another laptop: this one has no file yet.
    const d = getInvoiceDetail(db, r.invoice_id)
    const idx = d.payments.findIndex((p) => p.id === r.payment_id)
    r.file_path = join(getSettings(db).receiptsDir, d.invoice.date.slice(0, 4), d.invoice.date.slice(5, 7),
      `receipt-${docNo(d.invoice.number)}${idx > 0 ? `-p${idx + 1}` : ''}-${safeFileName(d.patient.full_name)}-${r.lang}.pdf`)
    db.prepare('UPDATE receipts SET file_path = ? WHERE id = ?').run(r.file_path, receiptId)
    if (existsSync(r.file_path)) return r.file_path
  }
  const payment = getInvoiceDetail(db, r.invoice_id).payments.find((p) => p.id === r.payment_id) ?? null
  const pdf = await renderReceipt(db, r.invoice_id, r.lang, payment, '')
  try {
    mkdirSync(dirname(r.file_path), { recursive: true })
    writeFileSync(r.file_path, pdf)
    return r.file_path
  } catch {
    // The old place is gone (another PC, a removed drive): use today's receipts folder.
    const file = join(getSettings(db).receiptsDir, 'restored', basename(r.file_path))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, pdf)
    db.prepare('UPDATE receipts SET file_path = ? WHERE id = ?').run(file, receiptId)
    return file
  }
}

/** A receipt file from before the letters: "receipt-3-...", "receipt-3-p2-...". */
const OLD_NAME = /^receipt-(\d+)((?:-p\d+)?-.*\.pdf)$/

/**
 * Once, after the numbers got their letter: every old PDF is made again as A-0003, and the old file is kept in
 * "before-renumbering" (patients hold paper with that number). Safe to stop half-way: the next start continues.
 */
export async function renumberOldReceipts(db: DB, stillOpen: () => boolean): Promise<number> {
  const rows = (db.prepare('SELECT r.id, r.file_path, i.letter, i.number FROM receipts r JOIN invoices i ON i.id = r.invoice_id ORDER BY r.id').all() as
    { id: number; file_path: string; letter: string; number: number }[]).filter((r) => OLD_NAME.test(basename(r.file_path)))
  let done = 0
  for (const r of rows) {
    if (!stillOpen()) return done
    const old = r.file_path
    const name = basename(old).replace(OLD_NAME, (_, n: string, rest: string) => `receipt-${r.letter}-${n.padStart(4, '0')}${rest}`)
    const next = join(dirname(old), name)
    try {
      // Two receipts of one invoice can share a file: the first one moved it, so it is made again only once.
      if (!existsSync(next) && existsSync(old)) {
        const row = db.prepare('SELECT * FROM receipts WHERE id = ?').get(r.id) as Receipt
        const payment = getInvoiceDetail(db, row.invoice_id).payments.find((p) => p.id === row.payment_id) ?? null
        const pdf = await renderReceipt(db, row.invoice_id, row.lang, payment, '')
        if (!stillOpen()) return done
        writeFileSync(next, pdf)
      }
      if (existsSync(old)) {
        const keep = join(dirname(old), 'before-renumbering')
        mkdirSync(keep, { recursive: true })
        renameSync(old, join(keep, basename(old)))
      }
      // A file that is missing is made again, with its new name, the first time it is opened (ensureReceiptFile).
      db.prepare('UPDATE receipts SET file_path = ? WHERE id = ?').run(next, r.id)
      done++
    } catch (e) {
      console.error('renumber receipt', r.id, e) // open in a viewer, drive missing...: tried again at the next start
    }
  }
  return done
}

const copiesDir = (): string => join(tmpdir(), 'clinic-manager-copies')

/** Remove the temporary copies (at start and when closing). */
export function clearReceiptCopies(): void {
  try {
    rmSync(copiesDir(), { recursive: true, force: true })
  } catch {
    /* a PDF viewer still has one open */
  }
}

/** A throw-away copy, so staff can open or attach a receipt without reaching the real files. */
export async function receiptCopy(db: DB, receiptId: number): Promise<string> {
  const file = await ensureReceiptFile(db, receiptId)
  const dir = join(copiesDir(), randomUUID())
  mkdirSync(dir, { recursive: true })
  const copy = join(dir, basename(file))
  copyFileSync(file, copy)
  return copy
}

/**
 * Create the PDF receipt for an invoice, in Arabic or English.
 * paymentId: which payment the receipt is for (undefined = first payment of the invoice).
 */
export async function generateReceipt(
  db: DB,
  user: SessionUser,
  invoiceId: number,
  lang: Lang,
  paymentId?: number | null
): Promise<Receipt> {
  const detail = getInvoiceDetail(db, invoiceId)
  const settings = getSettings(db)
  const payment =
    paymentId === undefined || paymentId === null
      ? (detail.payments[0] ?? null)
      : (detail.payments.find((p) => p.id === paymentId) ?? null)
  if (paymentId) assert(payment, 'payment_not_found')

  const pdf = await renderReceipt(db, invoiceId, lang, payment, user.displayName)

  const date = detail.invoice.date
  const dir = join(settings.receiptsDir, date.slice(0, 4), date.slice(5, 7))
  mkdirSync(dir, { recursive: true })
  const payIdx = payment ? detail.payments.findIndex((p) => p.id === payment.id) : -1
  const suffix = payIdx > 0 ? `-p${payIdx + 1}` : ''
  const file = join(dir, `receipt-${docNo(detail.invoice.number)}${suffix}-${safeFileName(detail.patient.full_name)}-${lang}.pdf`)
  writeFileSync(file, pdf)

  const id = Number(
    db
      .prepare(`INSERT INTO receipts(id, invoice_id, payment_id, lang, file_path, created_at) VALUES (${ID('receipts')},?,?,?,?,?)`)
      .run(invoiceId, payment?.id ?? null, lang, file, nowLocal()).lastInsertRowid
  )
  return db.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as Receipt
}
