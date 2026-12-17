import Database from 'better-sqlite3-multiple-ciphers'
import { BLOCK, FIRST_ID_TABLES, idTrigger } from './ids'
import { STOCK_SET } from './sync/merge'

export type DB = Database.Database

/** Open (or create) an SQLCipher-encrypted database with a raw 32-byte key. Throws if the key is wrong. */
export function openEncrypted(file: string, key: Buffer): DB {
  const db = new Database(file)
  try {
    applyKey(db, key)
    db.prepare('SELECT count(*) FROM sqlite_master').get()
  } catch (e) {
    db.close()
    throw e
  }
  db.pragma('foreign_keys = ON')
  return db
}

export function applyKey(db: DB, key: Buffer): void {
  db.pragma(`cipher='sqlcipher'`)
  db.pragma(`key="x'${key.toString('hex')}'"`)
}

export function rekey(db: DB, key: Buffer): void {
  db.pragma(`rekey="x'${key.toString('hex')}'"`)
}

/** Versioned schema migrations. Never edit an existing entry; append a new one. */
export const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE users(
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','staff')),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_login TEXT
  );
  CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE patients(
    id INTEGER PRIMARY KEY,
    file_no TEXT UNIQUE,
    full_name TEXT NOT NULL,
    phone TEXT, alt_phone TEXT, gender TEXT, birth_date TEXT, national_id TEXT,
    address TEXT, how_heard TEXT, allergies TEXT, medical_notes TEXT,
    created_at TEXT NOT NULL, updated_at TEXT
  );
  CREATE INDEX idx_patients_name ON patients(full_name);
  CREATE INDEX idx_patients_phone ON patients(phone);
  CREATE TABLE products(
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL, brand TEXT, category TEXT,
    unit TEXT NOT NULL DEFAULT 'unit',
    units_per_box REAL NOT NULL DEFAULT 1,
    sell_price REAL NOT NULL DEFAULT 0,
    cost_price REAL NOT NULL DEFAULT 0,
    min_stock_alert REAL NOT NULL DEFAULT 0,
    expires_after_opening_days INTEGER,
    barcode TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE batches(
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    lot_number TEXT, expiry_date TEXT, supplier TEXT,
    received_at TEXT NOT NULL,
    cost REAL NOT NULL DEFAULT 0,
    qty_total REAL NOT NULL,
    qty_remaining REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'sealed' CHECK(status IN ('sealed','opened','finished','discarded')),
    opened_at TEXT, opened_by INTEGER, closed_at TEXT, note TEXT
  );
  CREATE INDEX idx_batches_product ON batches(product_id, status);
  CREATE TABLE stock_movements(
    id INTEGER PRIMARY KEY,
    batch_id INTEGER REFERENCES batches(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    type TEXT NOT NULL,
    qty REAL NOT NULL,
    invoice_id INTEGER, patient_id INTEGER, user_id INTEGER, note TEXT,
    at TEXT NOT NULL
  );
  CREATE INDEX idx_moves_product ON stock_movements(product_id, at);
  CREATE TABLE services(id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE invoices(
    id INTEGER PRIMARY KEY,
    number INTEGER NOT NULL UNIQUE,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    date TEXT NOT NULL,
    subtotal REAL NOT NULL, discount REAL NOT NULL DEFAULT 0, total REAL NOT NULL,
    area_treated TEXT, doctor_notes TEXT, next_followup TEXT, notes TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','void')),
    created_by INTEGER, created_at TEXT NOT NULL,
    voided_at TEXT, voided_by INTEGER, void_reason TEXT
  );
  CREATE INDEX idx_invoices_patient ON invoices(patient_id);
  CREATE INDEX idx_invoices_date ON invoices(date);
  CREATE TABLE invoice_items(
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    kind TEXT NOT NULL,
    service_id INTEGER, product_id INTEGER, batch_id INTEGER,
    description TEXT NOT NULL,
    qty REAL NOT NULL, unit TEXT, unit_price REAL NOT NULL, line_total REAL NOT NULL,
    lot_number TEXT
  );
  CREATE INDEX idx_items_invoice ON invoice_items(invoice_id);
  CREATE TABLE payments(
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    patient_id INTEGER NOT NULL,
    amount REAL NOT NULL, method TEXT NOT NULL,
    at TEXT NOT NULL, user_id INTEGER, note TEXT
  );
  CREATE INDEX idx_payments_invoice ON payments(invoice_id);
  CREATE TABLE receipts(
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    payment_id INTEGER,
    lang TEXT NOT NULL, file_path TEXT NOT NULL,
    created_at TEXT NOT NULL, emailed_at TEXT, email_error TEXT
  );
  CREATE TABLE email_queue(
    id INTEGER PRIMARY KEY,
    receipt_id INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    sent_at TEXT
  );
  CREATE TABLE appointments(
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    start_at TEXT NOT NULL,
    duration_min INTEGER NOT NULL DEFAULT 30,
    type TEXT,
    status TEXT NOT NULL DEFAULT 'scheduled',
    notes TEXT
  );
  CREATE INDEX idx_appt_start ON appointments(start_at);
  CREATE TABLE photos(
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    kind TEXT NOT NULL DEFAULT 'other',
    taken_at TEXT NOT NULL,
    caption TEXT,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE audit_log(
    id INTEGER PRIMARY KEY,
    user_id INTEGER, username TEXT,
    action TEXT NOT NULL, entity TEXT, entity_id INTEGER, details TEXT,
    at TEXT NOT NULL
  );
  CREATE INDEX idx_audit_at ON audit_log(at);
  `,
  /* 2: who performed the visit (assistant / doctor), printed on the receipt */ `
  ALTER TABLE invoices ADD COLUMN performed_by TEXT;
  `,
  /* 3: sale currency + exchange rate (older sales: NULL currency = main currency, rate 1) */ `
  ALTER TABLE invoices ADD COLUMN currency TEXT;
  ALTER TABLE invoices ADD COLUMN rate REAL NOT NULL DEFAULT 1;
  `,
  /* 4: what a box holds: bottles, and the usual amount used for one patient */ `
  ALTER TABLE products ADD COLUMN bottles_per_box INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE products ADD COLUMN usual_qty REAL;
  ALTER TABLE products ADD COLUMN container TEXT;
  UPDATE products SET container = 'bottle' WHERE unit IN ('ml','unit');
  `,
  /* 5: stock notifications (box / bottle opened, finished, low stock) and what each user has read */ `
  CREATE TABLE notices(
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    nth INTEGER, of_total INTEGER,
    sealed INTEGER NOT NULL DEFAULT 0,
    remaining REAL NOT NULL DEFAULT 0,
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
  ALTER TABLE users ADD COLUMN notice_seen INTEGER NOT NULL DEFAULT 0;
  `,
  /* 6: custom access (JSON list of pages; NULL = normal access for the role) */ `
  ALTER TABLE users ADD COLUMN access TEXT;
  `,
  /* 7: several laptops: letters in invoice and file numbers, ids per laptop, stock calculated from its movements */ `
  CREATE TABLE device(no INTEGER NOT NULL, letter TEXT NOT NULL);
  INSERT INTO device(no, letter) VALUES (0, 'A');

  -- invoices.number was unique by itself; now it is unique per letter. SQLite needs the table rebuilt for that.
  CREATE TABLE invoices_new(
    id INTEGER PRIMARY KEY,
    letter TEXT NOT NULL DEFAULT 'A',
    number INTEGER NOT NULL,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    date TEXT NOT NULL,
    subtotal REAL NOT NULL, discount REAL NOT NULL DEFAULT 0, total REAL NOT NULL,
    area_treated TEXT, doctor_notes TEXT, next_followup TEXT, notes TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','void')),
    created_by INTEGER, created_at TEXT NOT NULL,
    voided_at TEXT, voided_by INTEGER, void_reason TEXT,
    performed_by TEXT,
    currency TEXT,
    rate REAL NOT NULL DEFAULT 1,
    UNIQUE(letter, number)
  );
  INSERT INTO invoices_new(id, letter, number, patient_id, date, subtotal, discount, total, area_treated, doctor_notes, next_followup, notes,
      status, created_by, created_at, voided_at, voided_by, void_reason, performed_by, currency, rate)
    SELECT id, 'A', number, patient_id, date, subtotal, discount, total, area_treated, doctor_notes, next_followup, notes,
      status, created_by, created_at, voided_at, voided_by, void_reason, performed_by, currency, rate FROM invoices;
  DROP TABLE invoices;
  ALTER TABLE invoices_new RENAME TO invoices;
  CREATE INDEX idx_invoices_patient ON invoices(patient_id);
  CREATE INDEX idx_invoices_date ON invoices(date);
  UPDATE patients SET file_no = 'A-' || CAST(file_no AS INTEGER) WHERE file_no <> '' AND file_no NOT GLOB '*[^0-9]*'
    AND NOT EXISTS (SELECT 1 FROM patients o WHERE o.id <> patients.id AND o.file_no NOT GLOB '*[^0-9]*'
                    AND CAST(o.file_no AS INTEGER) = CAST(patients.file_no AS INTEGER) AND o.id < patients.id);

  -- What each user has read, by time: ids of several laptops are not in time order.
  ALTER TABLE users ADD COLUMN notice_read TEXT NOT NULL DEFAULT '';
  UPDATE users SET notice_read = COALESCE((SELECT at || '|' || printf('%015d', id) FROM notices WHERE id <= users.notice_seen ORDER BY id DESC LIMIT 1), '');

  -- Stock = the sum of its movements. Old differences become one hidden movement, so no quantity changes today.
  INSERT INTO stock_movements(batch_id, product_id, type, qty, note, at)
    SELECT b.id, b.product_id, 'baseline', ROUND(b.qty_remaining - COALESCE((SELECT SUM(qty) FROM stock_movements m WHERE m.batch_id = b.id), 0), 4), NULL, b.received_at
    FROM batches b
    WHERE ABS(b.qty_remaining - COALESCE((SELECT SUM(qty) FROM stock_movements m WHERE m.batch_id = b.id), 0)) > 0.0001;
  CREATE INDEX idx_moves_batch ON stock_movements(batch_id);
  CREATE TRIGGER stock_sum AFTER INSERT ON stock_movements WHEN NEW.batch_id IS NOT NULL
  BEGIN UPDATE batches SET qty_remaining = ROUND((SELECT SUM(qty) FROM stock_movements WHERE batch_id = NEW.batch_id), 2) + 0.0 WHERE id = NEW.batch_id; END;

  CREATE TABLE id_seq(tbl TEXT PRIMARY KEY, next INTEGER NOT NULL);
  ${FIRST_ID_TABLES.map((t) => `INSERT INTO id_seq(tbl, next) SELECT '${t}', COALESCE(MAX(id), 0) + 1 FROM ${t};`).join('\n  ')}
  ${FIRST_ID_TABLES.map(idTrigger).join('\n')}
  `,
  /* 8: sync between laptops: what changed, when, and what was deleted (off until it is turned on) */ `
  ALTER TABLE device ADD COLUMN sync INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE sync_out(seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row TEXT NOT NULL, op TEXT NOT NULL, hlc TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE sync_clock(tbl TEXT NOT NULL, row TEXT NOT NULL, col TEXT NOT NULL, hlc TEXT NOT NULL, PRIMARY KEY(tbl, row, col)) WITHOUT ROWID;
  CREATE TABLE sync_tomb(tbl TEXT NOT NULL, row TEXT NOT NULL, hlc TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(tbl, row)) WITHOUT ROWID;
  CREATE TABLE sync_early(tbl TEXT NOT NULL, row TEXT NOT NULL, hlc TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(tbl, row, hlc)) WITHOUT ROWID;
  CREATE TABLE sync_state(k TEXT PRIMARY KEY, v TEXT NOT NULL);
  DROP TRIGGER stock_sum;
  CREATE TRIGGER stock_sum AFTER INSERT ON stock_movements WHEN NEW.batch_id IS NOT NULL
  BEGIN UPDATE batches SET ${STOCK_SET('NEW.batch_id')} WHERE id = NEW.batch_id; END;
  `,
  /* 9: branches. Every box is in one. Branch 1 (the main one, no name until the clinic gives it one) is the same row on
        every laptop, so nothing has to be sent for it. A product is kept in the main one (products.in_main) and/or in others
        (product_branches; the same pair twice, from two laptops, means the same). And: each user's logins are found fast, and
        users.stock = what staff may do with stock: add (1), remove (2), both (3). */ `
  CREATE TABLE branches(id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT '');
  INSERT INTO branches(id) VALUES (1);
  INSERT INTO id_seq(tbl, next) SELECT 'branches', no * ${BLOCK} + 2 FROM device;
  ${idTrigger('branches')}
  CREATE TABLE product_branches(id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, branch_id INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
  INSERT INTO id_seq(tbl, next) SELECT 'product_branches', no * ${BLOCK} + 1 FROM device;
  ${idTrigger('product_branches')}
  ALTER TABLE products ADD COLUMN in_main INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE batches ADD COLUMN branch_id INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE stock_movements ADD COLUMN from_branch INTEGER;
  ALTER TABLE stock_movements ADD COLUMN to_branch INTEGER;
  CREATE INDEX idx_audit_user ON audit_log(user_id, action, at);
  ALTER TABLE users ADD COLUMN stock INTEGER NOT NULL DEFAULT 0;
  `
]

/** This laptop's letter, in the numbers it gives. */
export function deviceLetter(db: DB): string {
  return (db.prepare('SELECT letter FROM device').get() as { letter: string }).letter
}

export function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number
  if (current >= MIGRATIONS.length) return
  // Rebuilding a table that others point to needs the checks off; the result is verified before it is kept.
  const broken = (): number => (db.pragma('foreign_key_check') as unknown[]).length
  db.pragma('foreign_keys = OFF')
  try {
    applyMigrations(db, current, broken)
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

function applyMigrations(db: DB, current: number, broken: () => number): void {
  const before = broken()
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v])
      if (broken() > before) throw new Error('migration ' + (v + 1) + ' broke a reference')
      db.pragma(`user_version = ${v + 1}`)
    })()
  }
}
