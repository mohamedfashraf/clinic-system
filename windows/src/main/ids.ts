/**
 * Several laptops create rows while offline, so ids must never clash: every laptop has its own block of ids
 * (laptop number x BLOCK). The counters live in the database (table id_seq) and only go up, so the id of a deleted row
 * is never given to a new one.
 */
export const BLOCK = 10_000_000_000

/** Ids of stock given back by a voided invoice: this + the id of the invoice line. Far above every laptop's block. */
export const RETURN_IDS = 4_000_000_000_000_000

/** The tables that had ids per laptop from the start: migration 7 is made from this list, so it never changes. */
export const FIRST_ID_TABLES = [
  'users', 'patients', 'products', 'batches', 'stock_movements', 'services', 'invoices', 'invoice_items',
  'payments', 'receipts', 'appointments', 'photos', 'audit_log', 'notices'
] as const
/** Tables whose rows get an id from the laptop's block. A new one is added here and to id_seq in its own migration. */
export const ID_TABLES = [...FIRST_ID_TABLES, 'branches', 'product_branches'] as const
export type IdTable = (typeof ID_TABLES)[number]

/** SQL for the next id of a table, used in every INSERT: `INSERT INTO patients(id, ...) VALUES (${ID('patients')}, ...)`. */
export const ID = (table: IdTable): string => `(SELECT next FROM id_seq WHERE tbl = '${table}')`

/** Trigger that moves a table's counter past every id of this laptop's block. */
export const idTrigger = (t: IdTable): string =>
  `CREATE TRIGGER seq_${t} AFTER INSERT ON ${t}
  WHEN NEW.id >= (SELECT next FROM id_seq WHERE tbl = '${t}') AND NEW.id < ((SELECT no FROM device) + 1) * ${BLOCK}
  BEGIN UPDATE id_seq SET next = NEW.id + 1 WHERE tbl = '${t}'; END;`
