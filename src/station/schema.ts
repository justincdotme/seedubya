const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY,
    email          TEXT NOT NULL UNIQUE,
    callsign       TEXT UNIQUE,
    status         TEXT NOT NULL CHECK (status IN ('invited', 'active', 'removed')),
    invited_by     INTEGER REFERENCES users(id),
    created_at     INTEGER NOT NULL,
    joined_at      INTEGER,
    last_active_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id         INTEGER PRIMARY KEY,
    from_user  INTEGER NOT NULL REFERENCES users(id),
    kind       TEXT NOT NULL CHECK (kind IN ('direct', 'room')),
    code       TEXT NOT NULL,
    text       TEXT,
    device     TEXT,
    created_at INTEGER NOT NULL,
    tx         TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS message_recipients (
    message_id        INTEGER NOT NULL REFERENCES messages(id),
    user_id           INTEGER NOT NULL REFERENCES users(id),
    read_at           INTEGER,
    first_unmasked_at INTEGER,
    PRIMARY KEY (message_id, user_id)
  )`,
  "CREATE INDEX IF NOT EXISTS recipients_by_user ON message_recipients (user_id, message_id)",
  "CREATE INDEX IF NOT EXISTS messages_by_sender ON messages (from_user, id)",
  "CREATE INDEX IF NOT EXISTS messages_by_kind ON messages (kind, id)",
  // Partial, so the unread total reads only unread rows however long the inbox grows.
  "CREATE INDEX IF NOT EXISTS unread_by_user ON message_recipients (user_id) WHERE read_at IS NULL",
  // In SQLite rather than memory, because a wake from hibernation would otherwise start every count afresh.
  `CREATE TABLE IF NOT EXISTS daily_sends (
    user_id INTEGER NOT NULL,
    day     INTEGER NOT NULL,
    count   INTEGER NOT NULL,
    PRIMARY KEY (user_id, day)
  ) WITHOUT ROWID`,
];

// Retries reuse their tx, so one sender's tx names one message.
const TX_INDEX = "CREATE UNIQUE INDEX IF NOT EXISTS messages_by_tx ON messages (from_user, tx) WHERE tx IS NOT NULL";

export function createSchema(sql: SqlStorage): void {
  for (const statement of STATEMENTS) sql.exec(statement);
  // CREATE TABLE IF NOT EXISTS leaves a messages table made before tx existed without the column.
  const columns = sql.exec<{ name: string }>("PRAGMA table_info(messages)").toArray();
  if (!columns.some((column) => column.name === "tx")) sql.exec("ALTER TABLE messages ADD COLUMN tx TEXT");
  sql.exec(TX_INDEX);
}
