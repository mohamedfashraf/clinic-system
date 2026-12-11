import Database from 'better-sqlite3-multiple-ciphers'

/*
 * Tests don't wait for the physical disk after every write: GitHub's is so slow that the runner gave up although every
 * test passed. Only the tests: the app keeps SQLite's full safety (a test in core.test.ts checks that).
 */
const proto = Database.prototype as { pragma: (this: unknown, q: string, o?: unknown) => unknown }
const real = proto.pragma
proto.pragma = function (q, o) {
  const r = real.call(this, q, o)
  if (/foreign_keys = ON/.test(q)) {
    real.call(this, 'synchronous = OFF')
    // No journal file made and deleted at every write (rolling back still works).
    real.call(this, 'journal_mode = MEMORY')
  }
  return r
}
