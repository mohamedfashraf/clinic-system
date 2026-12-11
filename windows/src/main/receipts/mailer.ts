import { docNo } from '@shared/numbers'
import { ensureReceiptFile } from './pdf'
import nodemailer from 'nodemailer'
import type { Receipt } from '@shared/types'
import type { DB } from '../db'
import { AppError, assert } from '../errors'
import { nowLocal } from '../util'
import { getInvoiceDetail } from '../services/invoices'
import { getSettings } from '../services/settings'
import { money, receiptSummary } from './template'

function transport(db: DB) {
  const e = getSettings(db).email
  assert(e.enabled && e.host && e.user && e.pass, 'email_not_configured')
  return {
    e,
    t: nodemailer.createTransport({ host: e.host, port: e.port, secure: e.secure, auth: { user: e.user, pass: e.pass } })
  }
}

export async function testEmail(db: DB): Promise<void> {
  const { e, t } = transport(db)
  assert(e.doctorEmail, 'doctor_email_missing')
  try {
    await t.sendMail({
      from: e.from || e.user,
      to: e.doctorEmail,
      subject: 'Clinic Manager - test email',
      text: 'Email sending works.'
    })
  } catch (err) {
    throw new AppError('email_failed', { message: String((err as Error).message).slice(0, 200) })
  }
}

/** Send one receipt PDF to the doctor's email. */
export async function sendReceiptEmail(db: DB, receiptId: number): Promise<void> {
  const r = db.prepare('SELECT * FROM receipts WHERE id = ?').get(receiptId) as Receipt | undefined
  assert(r, 'receipt_not_found')
  r.file_path = await ensureReceiptFile(db, receiptId)
  const { e, t } = transport(db)
  assert(e.doctorEmail, 'doctor_email_missing')
  const settings = getSettings(db)
  const detail = getInvoiceDetail(db, r.invoice_id)
  const payment = detail.payments.find((p) => p.id === r.payment_id) ?? null
  const text = receiptSummary({ detail, settings, lang: r.lang, payment, issuedBy: '' })
  const total = money(detail.invoice.total, detail.invoice.currency || settings.currency, r.lang)
  const subject =
    r.lang === 'ar'
      ? `إيصال ${docNo(detail.invoice.number)} - ${detail.patient.full_name} - ${total}`
      : `Receipt ${docNo(detail.invoice.number)} - ${detail.patient.full_name} - ${total}`
  try {
    await t.sendMail({
      from: e.from || e.user,
      to: e.doctorEmail,
      subject,
      text,
      attachments: [{ filename: r.file_path.split(/[\\/]/).pop(), path: r.file_path }]
    })
    db.prepare('UPDATE receipts SET emailed_at = ?, email_error = NULL WHERE id = ?').run(nowLocal(), receiptId)
  } catch (err) {
    const msg = String((err as Error).message).slice(0, 300)
    db.prepare('UPDATE receipts SET email_error = ? WHERE id = ?').run(msg, receiptId)
    throw new AppError('email_failed', { message: msg.slice(0, 200) })
  }
}

export function queueReceiptEmail(db: DB, receiptId: number): void {
  db.prepare('INSERT INTO email_queue(receipt_id, created_at) VALUES (?, ?)').run(receiptId, nowLocal())
}

let running = false

/** Send queued emails (also retries ones that failed while the PC was offline). */
export async function processEmailQueue(db: DB): Promise<void> {
  if (running) return
  running = true
  try {
    if (!getSettings(db).email.enabled) return
    const items = db
      .prepare('SELECT * FROM email_queue WHERE sent_at IS NULL AND attempts < 20 ORDER BY id LIMIT 20')
      .all() as { id: number; receipt_id: number }[]
    for (const q of items) {
      try {
        await sendReceiptEmail(db, q.receipt_id)
        db.prepare('UPDATE email_queue SET sent_at = ? WHERE id = ?').run(nowLocal(), q.id)
      } catch (err) {
        db.prepare('UPDATE email_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?').run(
          String((err as Error).message).slice(0, 300),
          q.id
        )
        if (err instanceof AppError && err.code === 'email_not_configured') break
      }
    }
  } finally {
    running = false
  }
}

export function pendingEmailCount(db: DB): number {
  return (db.prepare('SELECT count(*) AS c FROM email_queue WHERE sent_at IS NULL AND attempts < 20').get() as { c: number }).c
}
