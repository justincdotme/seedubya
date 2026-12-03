import { checkMessage, codeToWords, glyphCount } from "../shared/code";
import {
  DAILY_SAVE_LIMIT,
  MSG_MAX_BYTES,
  PAGE_SIZE,
  isValidTx,
  type MessageDto,
  type MessageKind,
  type MessageSummaryDto,
  type ReadState,
  type SenderDto,
} from "../shared/protocol";
import { parseNickname } from "../shared/validation";
import { apiError, type ApiResult } from "../worker/router";
import { bodyField, findUserById, type UserRow } from "./users";

type MessageRow = {
  id: number;
  from_user: number;
  kind: MessageKind;
  code: string;
  text: string | null;
  device: string | null;
  created_at: number;
  from_email: string;
  from_callsign: string | null;
};
type StateRow = { read_at: number | null; first_unmasked_at: number | null };
type InboxRow = MessageRow & StateRow;
type RecipientRow = StateRow & { user_id: number; email: string; callsign: string | null };

export type Content = { code: string; text: string | null };
export type ContentCheck = { ok: true; content: Content } | { ok: false; field: "code" | "text" };
export type NewMessage = {
  from: number;
  kind: MessageKind;
  content: Content;
  device: string | null;
  tx: string | null;
  recipients: ReadonlyArray<{ userId: number; read: boolean }>;
};

// Stands in for "no before" so each list keeps a single query.
const NO_UPPER_ID = Number.MAX_SAFE_INTEGER;
const DAY_MS = 86_400_000;
const BOXES: ReadonlySet<string> = new Set(["inbox", "sent", "room"]);
const encoder = new TextEncoder();

const ONE_MESSAGE = `
  SELECT m.id, m.from_user, m.kind, m.code, m.text, m.device, m.created_at,
         u.email AS from_email, u.callsign AS from_callsign
  FROM messages m JOIN users u ON u.id = m.from_user
  WHERE m.id = ?`;

const BY_TX = `
  SELECT m.id, m.from_user, m.kind, m.code, m.text, m.device, m.created_at,
         u.email AS from_email, u.callsign AS from_callsign
  FROM messages m JOIN users u ON u.id = m.from_user
  WHERE m.from_user = ? AND m.tx = ?`;

const INBOX_PAGE = `
  SELECT m.id, m.from_user, m.kind, m.code, m.text, m.device, m.created_at,
         u.email AS from_email, u.callsign AS from_callsign, r.read_at, r.first_unmasked_at
  FROM message_recipients r
  JOIN messages m ON m.id = r.message_id
  JOIN users u ON u.id = m.from_user
  WHERE r.user_id = ? AND r.message_id < ?
  ORDER BY r.message_id DESC
  LIMIT ?`;

const SENT_PAGE = `
  SELECT m.id, m.from_user, m.kind, m.code, m.text, m.device, m.created_at,
         u.email AS from_email, u.callsign AS from_callsign
  FROM messages m JOIN users u ON u.id = m.from_user
  WHERE m.from_user = ? AND m.id < ?
  ORDER BY m.id DESC
  LIMIT ?`;

const ROOM_PAGE = `
  SELECT m.id, m.from_user, m.kind, m.code, m.text, m.device, m.created_at,
         u.email AS from_email, u.callsign AS from_callsign
  FROM messages m JOIN users u ON u.id = m.from_user
  WHERE m.kind = 'room' AND m.id < ?
    AND (m.from_user = ? OR EXISTS (
      SELECT 1 FROM message_recipients r WHERE r.message_id = m.id AND r.user_id = ?))
  ORDER BY m.id DESC
  LIMIT ?`;

const RECIPIENTS = `
  SELECT r.user_id, u.email, u.callsign, r.read_at, r.first_unmasked_at
  FROM message_recipients r JOIN users u ON u.id = r.user_id
  WHERE r.message_id = ?
  ORDER BY r.user_id`;

const UNREAD_COUNT = "SELECT COUNT(*) AS unread FROM message_recipients WHERE user_id = ? AND read_at IS NULL";

const OWN_STATE = "SELECT read_at, first_unmasked_at FROM message_recipients WHERE message_id = ? AND user_id = ?";

const DAILY_COUNT = "SELECT count FROM daily_sends WHERE user_id = ? AND day = ?";

const COUNT_SEND = `
  INSERT INTO daily_sends (user_id, day, count) VALUES (?, ?, 1)
  ON CONFLICT (user_id, day) DO UPDATE SET count = count + 1`;

export function checkContent(code: unknown, text: unknown): ContentCheck {
  const typed = text === undefined || text === "" ? null : text;
  if (typeof code !== "string") return { ok: false, field: "code" };
  if (typed !== null && typeof typed !== "string") return { ok: false, field: "text" };
  // The parser accepts any run of spacing, so without a byte cap a member could store text of any size.
  if (typed !== null && encoder.encode(typed).length > MSG_MAX_BYTES) return { ok: false, field: "text" };
  const check = checkMessage(code, typed);
  return check.ok ? { ok: true, content: { code, text: typed } } : { ok: false, field: check.field };
}

export function storeMessage(sql: SqlStorage, message: NewMessage, now: number): number {
  const { id } = sql
    .exec<{ id: number }>(
      "INSERT INTO messages (from_user, kind, code, text, device, created_at, tx) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
      message.from,
      message.kind,
      message.content.code,
      message.content.text,
      message.device,
      now,
      message.tx,
    )
    .one();
  for (const recipient of message.recipients) {
    sql.exec(
      "INSERT INTO message_recipients (message_id, user_id, read_at) VALUES (?, ?, ?)",
      id,
      recipient.userId,
      recipient.read ? now : null,
    );
  }
  // Counted here so every caller counts inside the transaction that stores the message.
  sql.exec(COUNT_SEND, message.from, utcDay(now));
  return id;
}

export function underDailyLimit(sql: SqlStorage, from: number, now: number): boolean {
  const row = sql.exec<{ count: number }>(DAILY_COUNT, from, utcDay(now)).toArray()[0];
  return (row?.count ?? 0) < DAILY_SAVE_LIMIT;
}

function utcDay(now: number): number {
  return Math.floor(now / DAY_MS);
}

// A tx the sender already used names a send whose answer was lost, so the retry gets that message back.
export function findByTx(sql: SqlStorage, from: number, tx: string): MessageRow | null {
  return sql.exec<MessageRow>(BY_TX, from, tx).toArray()[0] ?? null;
}

export function sendDirect(sql: SqlStorage, caller: UserRow, body: unknown, now: number): ApiResult {
  const tx = bodyField(body, "tx");
  if (!isValidTx(tx)) return apiError(400, "invalid", { field: "tx" });
  const saved = findByTx(sql, caller.id, tx);
  if (saved !== null) return { status: 201, body: { message: toMessageDto(sql, saved, caller.id) } };
  const to = bodyField(body, "to");
  const recipient = typeof to === "number" && Number.isSafeInteger(to) ? findUserById(sql, to) : null;
  if (recipient === null || recipient.status !== "active") return apiError(400, "invalid", { field: "to" });
  const check = checkContent(bodyField(body, "code"), bodyField(body, "text"));
  if (!check.ok) return apiError(400, "invalid", { field: check.field });
  const device = parseNickname(bodyField(body, "device") ?? null);
  if (!device.ok) return apiError(400, "invalid", { field: "device" });
  if (!underDailyLimit(sql, caller.id, now)) return apiError(429, "daily_limit");
  const id = storeMessage(
    sql,
    {
      from: caller.id,
      kind: "direct",
      content: check.content,
      device: device.value,
      tx,
      recipients: [{ userId: recipient.id, read: false }],
    },
    now,
  );
  const row = sql.exec<MessageRow>(ONE_MESSAGE, id).one();
  return { status: 201, body: { message: toMessageDto(sql, row, caller.id) } };
}

export function listMessages(sql: SqlStorage, caller: UserRow, box: string | null, before: number | null): ApiResult {
  if (box === null || !BOXES.has(box)) return apiError(400, "invalid", { field: "box" });
  if (before !== null && !(Number.isSafeInteger(before) && before > 0)) {
    return apiError(400, "invalid", { field: "before" });
  }
  const below = before ?? NO_UPPER_ID;
  const limit = PAGE_SIZE + 1;
  if (box === "inbox") {
    const listed = page(sql.exec<InboxRow>(INBOX_PAGE, caller.id, below, limit).toArray(), toSummaryDto);
    const { unread } = sql.exec<{ unread: number }>(UNREAD_COUNT, caller.id).one();
    return { status: 200, body: { ...listed, unread } };
  }
  const rows =
    box === "sent"
      ? sql.exec<MessageRow>(SENT_PAGE, caller.id, below, limit).toArray()
      : sql.exec<MessageRow>(ROOM_PAGE, below, caller.id, caller.id, limit).toArray();
  return { status: 200, body: page(rows, (row) => toMessageDto(sql, row, caller.id)) };
}

export function openMessage(sql: SqlStorage, caller: UserRow, id: number, now: number): ApiResult {
  const row = sql.exec<MessageRow>(ONE_MESSAGE, id).toArray()[0];
  const mine = sql.exec<StateRow>(OWN_STATE, id, caller.id).toArray()[0];
  if (row === undefined || (mine === undefined && row.from_user !== caller.id)) return apiError(404, "not_found");
  if (mine !== undefined && mine.read_at === null) {
    sql.exec("UPDATE message_recipients SET read_at = ? WHERE message_id = ? AND user_id = ?", now, id, caller.id);
  }
  return { status: 200, body: { message: toMessageDto(sql, row, caller.id) } };
}

export function unmask(sql: SqlStorage, caller: UserRow, id: number, now: number): ApiResult {
  sql.exec(
    "UPDATE message_recipients SET first_unmasked_at = ? WHERE message_id = ? AND user_id = ? AND first_unmasked_at IS NULL",
    now,
    id,
    caller.id,
  );
  const mine = sql.exec<StateRow>(OWN_STATE, id, caller.id).toArray()[0];
  if (mine === undefined) return apiError(404, "not_found");
  return { status: 200, body: { firstUnmaskedAt: mine.first_unmasked_at } };
}

function toMessageDto(sql: SqlStorage, row: MessageRow, viewerId: number): MessageDto {
  const recipients = sql.exec<RecipientRow>(RECIPIENTS, row.id).toArray();
  const mine = recipients.find((recipient) => recipient.user_id === viewerId);
  const first = recipients[0];
  const direct = row.kind === "direct";
  return {
    id: row.id,
    kind: row.kind,
    from: senderOf(row),
    device: row.device,
    to: direct && first !== undefined ? recipientSender(first) : null,
    createdAt: row.created_at,
    code: row.code,
    text: row.text,
    myState: mine === undefined ? null : readState(mine),
    recipientState: direct && first !== undefined && row.from_user === viewerId ? readState(first) : null,
    recipients: direct ? null : recipients.map(recipientSender),
  };
}

function toSummaryDto(row: InboxRow): MessageSummaryDto {
  return {
    id: row.id,
    kind: row.kind,
    from: senderOf(row),
    device: row.device,
    createdAt: row.created_at,
    length: glyphLength(row.code),
    read: row.read_at !== null,
    firstUnmaskedAt: row.first_unmasked_at,
  };
}

function senderOf(row: MessageRow): SenderDto {
  return { id: row.from_user, username: row.from_email, callsign: row.from_callsign };
}

function recipientSender(row: RecipientRow): SenderDto {
  return { id: row.user_id, username: row.email, callsign: row.callsign };
}

function readState(row: StateRow): ReadState {
  return { readAt: row.read_at, firstUnmaskedAt: row.first_unmasked_at };
}

function glyphLength(code: string): number {
  const words = codeToWords(code);
  return words === null ? 0 : glyphCount(words);
}

function page<R, D>(rows: R[], toDto: (row: R) => D): { messages: D[]; more: boolean } {
  return { messages: rows.slice(0, PAGE_SIZE).map(toDto), more: rows.length > PAGE_SIZE };
}

export function storeRoomMessage(
  sql: SqlStorage,
  sender: UserRow,
  content: Content,
  device: string | null,
  tx: string,
  present: ReadonlySet<number>,
  now: number,
): number {
  const others = sql
    .exec<{ id: number }>("SELECT id FROM users WHERE status = 'active' AND id != ? ORDER BY id", sender.id)
    .toArray();
  return storeMessage(
    sql,
    {
      from: sender.id,
      kind: "room",
      content,
      device,
      tx,
      recipients: others.map(({ id }) => ({ userId: id, read: present.has(id) })),
    },
    now,
  );
}
