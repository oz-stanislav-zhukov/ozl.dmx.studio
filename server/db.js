import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Own database, never the NY27 one. Snapshots are opaque ciphertext here.
export function openDB(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(resolve(directory, 'studio-accounts.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS invites (
      hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, created INTEGER NOT NULL,
      salt TEXT NOT NULL, auth TEXT NOT NULL, wrapped TEXT NOT NULL,
      recovery_auth TEXT NOT NULL, recovery_wrapped TEXT NOT NULL,
      nick TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS snapshots (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, device TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS snapshots_account ON snapshots (account, seq);
    CREATE TABLE IF NOT EXISTS plays (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      id TEXT NOT NULL, set_id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, song TEXT NOT NULL,
      started INTEGER NOT NULL, ended INTEGER NOT NULL, played INTEGER NOT NULL, updated INTEGER NOT NULL, closed INTEGER NOT NULL,
      UNIQUE (account, id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS plays_time ON plays (account, started DESC, seq DESC);
    CREATE INDEX IF NOT EXISTS plays_title ON plays (title, started);
    -- One play told by several Studios: what each of them counted.
    CREATE TABLE IF NOT EXISTS play_parts (
      account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, id TEXT NOT NULL, seq INTEGER NOT NULL, set_id TEXT NOT NULL,
      started INTEGER NOT NULL, ended INTEGER NOT NULL, played INTEGER NOT NULL, closed INTEGER NOT NULL,
      PRIMARY KEY (account, id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS play_parts_seq ON play_parts (seq);
    CREATE TABLE IF NOT EXISTS sets (
      account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, id TEXT NOT NULL,
      started INTEGER NOT NULL, ended INTEGER NOT NULL, played INTEGER NOT NULL, offset INTEGER NOT NULL,
      PRIMARY KEY (account, id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS covers (
      id TEXT PRIMARY KEY, key TEXT NOT NULL, image BLOB, updated INTEGER NOT NULL
    ) STRICT;
  `)
  // Columns added after the first release. handle is the nickname of an open page.
  const columns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(row => row.name))
  if (!columns.has('record')) db.exec('ALTER TABLE accounts ADD COLUMN record INTEGER NOT NULL DEFAULT 1')
  if (!columns.has('handle')) db.exec('ALTER TABLE accounts ADD COLUMN handle TEXT')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_handle ON accounts (handle)')
  return db
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
