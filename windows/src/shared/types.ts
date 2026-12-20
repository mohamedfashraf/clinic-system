import type { Page } from './access'

// Types shared between the Electron main process and the React renderer.

export type Role = 'admin' | 'staff'

/** Money per currency, main currency first. Different currencies are never added together or converted. */
export type Amounts = { currency: string; amount: number }[]

/** Currencies a sale can be made in. The clinic's main currency is Settings.currency (usually EGP). */
export const CURRENCIES = ['EGP', 'USD', 'EUR', 'GBP', 'SAR', 'AED', 'KWD', 'QAR', 'JOD'] as const
export type Lang = 'ar' | 'en'

export interface SessionUser {
  id: number
  username: string
  displayName: string
  role: Role
  /** Custom access: only these pages. null = the normal access of the role. */
  access: Page[] | null
  /** Developer: sees only the app's health, no clinic data (shared/access.ts). */
  dev?: boolean
  /** Staff: may add (1) and/or remove (2) stock (shared/access.ts). */
  stock?: number
}

export interface ApiOk<T> {
  ok: true
  data: T
}
export interface ApiErr {
  ok: false
  error: string
  params?: Record<string, string | number>
  message?: string
}
export type ApiResult<T> = ApiOk<T> | ApiErr

export interface AppStatus {
  isSetup: boolean
  user: SessionUser | null
  version: string
}

export interface User {
  id: number
  username: string
  display_name: string
  role: Role
  /** Stored pages (JSON); `pages` is the same, read. */
  access: string | null
  pages?: Page[] | null
  /** Developer (stored as staff with access ["dev"]). */
  dev?: boolean
  /** Staff: may add (1) and/or remove (2) stock. */
  stock: number
  active: number
  created_at: string
  last_login: string | null
}

export interface Patient {
  id: number
  file_no: string | null
  full_name: string
  phone: string | null
  alt_phone: string | null
  gender: string | null
  birth_date: string | null
  national_id: string | null
  address: string | null
  how_heard: string | null
  allergies: string | null
  medical_notes: string | null
  created_at: string
  updated_at: string | null
}

export interface PatientListRow extends Patient {
  balance: Amounts
  last_visit: string | null
}

export type PatientInput = Omit<Patient, 'id' | 'created_at' | 'updated_at'>

export interface Product {
  id: number
  name: string
  brand: string | null
  category: string | null
  unit: string
  /** Total amount in one box (bottles_per_box × amount in each bottle). */
  units_per_box: number
  bottles_per_box: number
  /** What is inside the box: bottle, vial, syringe… or any word the clinic typed. Null = pieces that are just counted. */
  container: string | null
  /** Usual amount used for one patient (null = not set). Prefills the sale and estimates patients left. */
  usual_qty: number | null
  sell_price: number
  cost_price: number
  min_stock_alert: number
  expires_after_opening_days: number | null
  barcode: string | null
  active: number
  created_at: string
}

export interface ProductWithStock extends Product {
  stock: number
  /** Stock without expired boxes (what a sale can really use). */
  usable: number
  sealed_boxes: number
  opened_boxes: number
  next_expiry: string | null
  /** Where it is (branches that have some), whatever branch was asked for. */
  branches: { branch_id: number; stock: number; usable: number }[]
  /** The branches it is kept in, also without stock. */
  branch_ids: number[]
}

/** A place where stock is kept. The main one has no name until the clinic gives it one. */
export interface Branch {
  id: number
  name: string
  active: number
  created_at: string
  /** Sealed and opened boxes in it. */
  boxes: number
}

export type ProductInput = Omit<Product, 'id' | 'created_at' | 'active'> & {
  active?: number
  /** Edit only: also set the new box size on full sealed boxes received with another size. */
  resizeSealed?: boolean
  /** The branches it is kept in. Missing: a new product goes to the main one, an old one stays where it is. */
  branchIds?: number[]
}

export interface StockNotice {
  id: number
  at: string
  type: 'box_opened' | 'bottle_opened' | 'box_finished' | 'low_stock' | 'out_of_stock'
  product_id: number
  product_name: string
  unit: string
  container: string | null
  /** bottle_opened: bottle number `nth` of `of` in the box. */
  nth: number | null
  of: number | null
  /** Sealed boxes left at that moment, and the amount left (in the box, or of the product for stock warnings). */
  sealed: number
  remaining: number
  user_name: string | null
  invoice_number: string | null
  /** Time, then id: what "read" positions are compared by. */
  key: string
  patient_name: string | null
}

export type BatchStatus = 'sealed' | 'opened' | 'finished' | 'discarded'

export interface Batch {
  id: number
  product_id: number
  lot_number: string | null
  expiry_date: string | null
  supplier: string | null
  received_at: string
  cost: number
  qty_total: number
  qty_remaining: number
  status: BatchStatus
  opened_at: string | null
  opened_by: number | null
  opened_by_name?: string | null
  closed_at: string | null
  note: string | null
  branch_id: number
}

export interface StockMovement {
  id: number
  batch_id: number | null
  product_id: number
  type: string
  qty: number
  invoice_id: number | null
  invoice_number?: string | null
  patient_id: number | null
  patient_name?: string | null
  user_id: number | null
  user_name?: string | null
  lot_number?: string | null
  note: string | null
  /** type 'transfer': between which branches. */
  from_branch: number | null
  to_branch: number | null
  at: string
}

export interface ReceiveStockInput {
  productId: number
  boxes: number
  lotNumber?: string
  expiryDate?: string | null
  supplier?: string
  costPerBox?: number
  unitsPerBox?: number
  note?: string
  /** Default: the main branch. */
  branchId?: number
}

export interface Service {
  id: number
  name: string
  price: number
  active: number
}

export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'wallet' | 'other'

export interface InvoiceItemInput {
  kind: 'service' | 'product' | 'custom'
  serviceId?: number | null
  productId?: number | null
  description?: string
  qty: number
  unitPrice: number
}

export interface CreateInvoiceInput {
  /** Take products only from this branch. Default: from any. */
  branchId?: number
  patientId: number
  date?: string
  items: InvoiceItemInput[]
  discount: number
  payment: { amount: number; method: PaymentMethod }
  areaTreated?: string
  doctorNotes?: string
  nextFollowup?: string | null
  notes?: string
  /** Sale currency (default: the clinic's main currency). The prices above are in it; nothing is converted. */
  currency?: string
  /** Who did the procedure/sale (shown on the receipt). Defaults to the logged-in user. */
  performedBy?: string
  receiptLang: Lang
  emailDoctor: boolean
}

export interface Invoice {
  id: number
  number: string
  patient_id: number
  patient_name?: string
  date: string
  subtotal: number
  discount: number
  total: number
  paid: number
  remaining: number
  area_treated: string | null
  doctor_notes: string | null
  next_followup: string | null
  notes: string | null
  performed_by: string | null
  /** null = the clinic's main currency (older sales). */
  currency: string | null
  /** Old sales only: the exchange rate of the day. 1 = main currency, 0 = another currency without a rate. */
  rate: number
  status: 'active' | 'void'
  created_by: number | null
  created_by_name?: string | null
  created_at: string
  void_reason: string | null
}

export interface InvoiceItem {
  id: number
  invoice_id: number
  kind: 'service' | 'product' | 'custom'
  service_id: number | null
  product_id: number | null
  batch_id: number | null
  description: string
  qty: number
  unit: string | null
  unit_price: number
  line_total: number
  lot_number: string | null
}

export interface Payment {
  id: number
  invoice_id: number
  patient_id: number
  amount: number
  method: PaymentMethod
  at: string
  user_id: number | null
  user_name?: string | null
  note: string | null
}

export interface Receipt {
  id: number
  invoice_id: number
  payment_id: number | null
  lang: Lang
  file_path: string
  created_at: string
  emailed_at: string | null
  email_error: string | null
}

/** One row of the Receipts page. */
export interface ReceiptListRow extends Receipt {
  receipt_no: string
  invoice_number: string
  invoice_status: 'active' | 'void'
  patient_id: number
  patient_name: string
  patient_phone: string | null
  amount: number | null
  method: PaymentMethod | null
  currency: string | null
}

export interface InvoiceDetail {
  invoice: Invoice
  patient: Patient
  items: InvoiceItem[]
  payments: Payment[]
  receipts: Receipt[]
  patientBalance: Amounts
}

export interface CreateInvoiceResult {
  invoiceId: number
  number: string
  receipt: Receipt | null
  receiptError?: string
}

export interface Appointment {
  id: number
  patient_id: number
  patient_name?: string
  patient_phone?: string | null
  start_at: string
  duration_min: number
  type: string | null
  status: 'scheduled' | 'arrived' | 'done' | 'cancelled' | 'no_show'
  notes: string | null
}

export type AppointmentInput = Omit<Appointment, 'id' | 'patient_name' | 'patient_phone'>

export interface Photo {
  id: number
  patient_id: number
  kind: 'before' | 'after' | 'other'
  taken_at: string
  caption: string | null
  mime: string
  created_at: string
}

export interface PatientProfile {
  patient: Patient
  balance: Amounts
  totalSpent: Amounts
  invoices: Invoice[]
  productsUsed: (InvoiceItem & { date: string; invoice_number: string })[]
  photos: Photo[]
  appointments: Appointment[]
}

export interface DashboardData {
  /** Things two laptops did at the same time while offline, for a person to decide. */
  attention: {
    minus: { product_id: number; product: string; unit: string; qty: number }[]
    overpaid: { invoice_id: number; number: string; patient: string; over: number; currency: string | null }[]
  }
  todayRevenue: Amounts
  todayInvoices: number
  monthRevenue: Amounts
  outstanding: Amounts
  patientsCount: number
  newPatientsMonth: number
  todayAppointments: Appointment[]
  lowStock: ProductWithStock[]
  /** branch_name: null = there is only one branch, '' = the main one without a name. */
  expiring: (Batch & { product_name: string; unit: string; branch_name: string | null })[]
  openedExpiring: (Batch & { product_name: string; unit: string; open_expiry: string; branch_name: string | null })[]
  followups: { invoice_id: number; patient_id: number; patient_name: string; phone: string | null; next_followup: string }[]
  monthly: { month: string; revenue: number }[]
  /** Collected in the same period of last month (1st to today's day-of-month), for the comparison. */
  lastMonthSamePeriod: number
  /** Collected per day this month (for the small chart). */
  daily: { day: string; revenue: number }[]
  /** Last 6 sales/visits (amounts in each sale's own currency). */
  recentSales: { invoice_id: number; number: string; date: string; patient_id: number; patient_name: string; total: number; paid: number; currency: string | null; receipt_id: number | null }[]
  /** Currencies that have sales, and the one the charts (monthly, daily, lastMonthSamePeriod) are in. */
  currencies: string[]
  shownCurrency: string
}

/** All amounts in the main currency, except `other`. */
export interface ProfitData {
  products: { id: number; name: string; unit: string; qty: number; sales: number; cost: number; waste: number; profit: number; unknownQty: number }[]
  productSales: number
  serviceSales: number
  cost: number
  waste: number
  profit: number
  /** Sales in other currencies, and what the stock they used cost: not part of the profit (nothing is converted). */
  other: Amounts
  otherCost: number
}

export interface ReportData {
  profit: ProfitData
  revenueByDay: { day: string; revenue: number }[]
  byMethod: { method: string; total: Amounts }[]
  topServices: { name: string; count: number; total: Amounts }[]
  productUsage: { name: string; unit: string; qty: number; total: Amounts }[]
  referral: { source: string; count: number }[]
  waste: { name: string; unit: string; qty: number }[]
  totals: { revenue: Amounts; invoiced: Amounts; discounts: Amounts; invoices: number; stockCost: number }
  currencies: string[]
  shownCurrency: string
}

export interface AuditEntry {
  id: number
  user_id: number | null
  username: string | null
  action: string
  entity: string | null
  entity_id: number | null
  details: string | null
  at: string
  /** Letter of the laptop it was done on. */
  laptop: string | null
  laptopName: string | null
  /** Name of the patient, product, service or user it is about. */
  subject: string | null
}

export interface AuditFilter {
  q?: string
  /** Activities whose on-screen name matches q. */
  qActions?: string[]
  actions?: string[]
  username?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface AuditPage {
  rows: AuditEntry[]
  total: number
  users: string[]
  actions: string[]
}

export interface EmailSettings {
  enabled: boolean
  host: string
  port: number
  secure: boolean
  user: string
  pass: string
  from: string
  doctorEmail: string
  autoSend: boolean
}

export interface Settings {
  clinicName: string
  clinicNameAr: string
  clinicAddress: string
  clinicPhone: string
  /** Shown on receipts without https:// ("" = none). */
  clinicWebsite: string
  clinicLogo: string | null
  currency: string
  autoLockMinutes: number
  receiptDefaultLang: Lang
  receiptPaper: 'A4' | 'A5'
  receiptFooter: string
  receiptsDir: string
  backupDir: string
  doctorWhatsapp: string
  countryCode: string
  email: EmailSettings
  lastAutoBackup: string | null
  /** Why the last backup failed (null = it worked), and photos that exist nowhere any more. */
  backupError: string | null
  backupMissingPhotos: number
  /** Second copy of every backup ('' = none): USB drive, OneDrive... */
  backupCopyDir: string
  lastBackupCopy: string | null
  backupCopyError: string | null
  /** Printer for receipts ('' = ask every time) and whether to print without the dialog. */
  printer: string
  printSilent: boolean
  /** Last exchange rate used per currency (1 unit = N main currency), to prefill the sale screen. */
  rates: Record<string, number>
}

export interface BackupHeader {
  format: 'clinicbak'
  version: number
  createdAt: string
  appVersion: string
  clinicName: string
  counts: { patients: number; invoices: number; products: number; photos?: number }
}

export interface SyncStatus {
  on: boolean
  state: 'off' | 'connecting' | 'online' | 'offline' | 'problem'
  /** What is wrong (state "problem"), or why sync is off. */
  reason: string | null
  last: string | null
  /** Changes not sent yet. */
  waiting: number
  letter: string
  name: string | null
  url: string | null
  laptops: number
  missingPhotos: number
  hostname: string
  /** The setup code is on this PC: sync can be turned on with the password alone. */
  ready: boolean
}

export interface SyncDevice {
  /** An invitation nobody used yet: until when it works. */
  pending: string | null
  id: string
  letter: string
  name: string
  blocked: boolean
  me: boolean
  /** Who may log in on it (user ids). Null = everyone. */
  users: number[] | null
  seen: string | null
  /** Its line to the service is open now. */
  connected: boolean
  /** Who is logged in (connected) or was last (not connected), and its app version. Null = it never said. */
  user: number | null
  userName: string | null
  version: string | null
  /** Messages it has not received yet. */
  behind: number
  /** Does it have the same data as this one? Null for this one, blocked and invited ones. */
  check: SyncCheck | null
  /** Kinds of data (tables) that are not the same. */
  diff: string[]
}

/** same / still receiving (connected) / will when it is online again / not the same / it never said (older app). */
export type SyncCheck = 'same' | 'catching' | 'away' | 'differ' | 'unknown'

export interface SyncOverview {
  rows: SyncDevice[]
  /** Space used in the service, and what the free plan gives. */
  used: number
  limit: number
  /** Used today (the limits start again at midnight UTC). */
  today: { requests: number; rows: number }
  perDay: { requests: number; rows: number }
  online: boolean
  /** All laptops together; null when none can be compared. */
  check: SyncCheck | null
  checkedAt: string
}

export interface BackupStatus {
  /** bad = the data is not being backed up; warn = it is, but something could still be lost. */
  level: 'ok' | 'warn' | 'bad'
  last: string | null
  error: string | null
  copyDir: string
  lastCopy: string | null
  copyError: string | null
  copyLate: boolean
  /** A backup is kept somewhere that survives this PC's disk dying. */
  offDisk: boolean
  missingPhotos: number
  /** Folder to offer when OneDrive is set up on this PC. */
  oneDrive: string | null
}

export interface AutoBackup {
  name: string
  path: string
  createdAt: string
  size: number
}

export type UpdaterStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string; notes: string; size: number }
  | { state: 'not-available'; version: string }
  | { state: 'downloading'; version: string; percent: number; transferred: number; total: number; bytesPerSecond: number }
  | { state: 'downloaded'; version: string }
  /** reason: plain words (shared/exceptions); message: the technical text, for the developer screens only.
   *  during 'download': the update is still there, the button offers the download again. */
  | { state: 'error'; reason: string; message: string; during: 'check' | 'download'; version?: string; size?: number }
  | { state: 'dev' }

/** What the developer screens show: the app's health, never clinic data. */
export interface DevHealth {
  app: {
    version: string; electron: string; chrome: string; node: string; packaged: boolean; os: string; cpus: number; cpu: string
    memoryTotal: number; memoryFree: number; pcUptime: number; appUptime: number; mainMemory: number; appMemory: number; processes: number
  }
  database: { version: number; latest: number; bytes: number; check: string; tables: { table: string; rows: number }[] }
  folders: { data: { files: number; bytes: number }; photos: { files: number; bytes: number } }
  sync: SyncStatus
  /** Null when sync is off or the service can't be reached. */
  laptops: SyncOverview | null
  backup: BackupStatus
  backups: { count: number; bytes: number; newest: string | null }
  updater: UpdaterStatus
  emailWaiting: number
}

export interface DevLogEntry {
  at: string
  level: 'error' | 'warn'
  text: string
}

/** Login with the device's fingerprint, face or PIN: what the device has (null = nothing) and who uses it here. */
export interface HelloStatus {
  kind: 'hello' | 'face' | 'touch' | 'code' | null
  users: string[]
}
