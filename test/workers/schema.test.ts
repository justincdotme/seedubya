import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { createSchema } from "../../src/station/schema";

const MESSAGES_BEFORE_TX = `CREATE TABLE messages (
  id         INTEGER PRIMARY KEY,
  from_user  INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT NOT NULL CHECK (kind IN ('direct', 'room')),
  code       TEXT NOT NULL,
  text       TEXT,
  device     TEXT,
  created_at INTEGER NOT NULL
)`;

const INSERT_TX = "INSERT INTO messages (from_user, kind, code, created_at, tx) VALUES (1, 'room', '...-.-', 2, 'k3f9a1b2c4d5')";

function outcome(run: () => void): "stored" | "refused" {
  try {
    run();
    return "stored";
  } catch {
    return "refused";
  }
}

// A Station of its own, so dropping tables leaves the one the other tests share alone.
it("adds tx to a messages table made before it, keeps the old rows, and runs again as a no-op", async () => {
  const migrated = await runInDurableObject(env.STATION.getByName("schema-before-tx"), (_instance, state) => {
    const sql = state.storage.sql;
    sql.exec("DROP TABLE IF EXISTS message_recipients");
    sql.exec("DROP TABLE IF EXISTS messages");
    sql.exec("DELETE FROM users");
    sql.exec(MESSAGES_BEFORE_TX);
    sql.exec("INSERT INTO users (id, email, status, created_at) VALUES (1, 'you@example.com', 'active', 0)");
    sql.exec("INSERT INTO messages (from_user, kind, code, created_at) VALUES (1, 'room', '...-.-', 0), (1, 'room', '...-.-', 1)");
    createSchema(sql);
    createSchema(sql);
    return {
      columns: sql.exec<{ name: string }>("PRAGMA table_info(messages)").toArray().map((column) => column.name),
      oldTx: sql.exec<{ tx: string | null }>("SELECT tx FROM messages ORDER BY id").toArray().map((row) => row.tx),
      first: outcome(() => sql.exec(INSERT_TX)),
      repeat: outcome(() => sql.exec(INSERT_TX)),
    };
  });
  expect(migrated).toEqual({
    columns: ["id", "from_user", "kind", "code", "text", "device", "created_at", "tx"],
    oldTx: [null, null],
    first: "stored",
    repeat: "refused",
  });
});
