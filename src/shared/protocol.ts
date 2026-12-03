export type ErrorCode =
  | "unauthenticated" | "bad_origin" | "not_member" | "forbidden"
  | "not_found" | "invalid" | "conflict" | "rate_limited" | "daily_limit";
export type ApiError = { error: ErrorCode; field?: string; username?: string };

export type UserStatus = "invited" | "active" | "removed";
export type UserDto = {
  id: number; username: string; callsign: string | null; status: UserStatus;
  isAdmin: boolean; lastActiveAt: number | null; online: boolean; inRoom: number;
};
export type SenderDto = { id: number; username: string; callsign: string | null };
export type ReadState = { readAt: number | null; firstUnmaskedAt: number | null };
export type MessageKind = "direct" | "room";
export type MessageSummaryDto = {
  id: number; kind: MessageKind; from: SenderDto; device: string | null;
  createdAt: number; length: number; read: boolean; firstUnmaskedAt: number | null;
};
export type MessageDto = {
  id: number; kind: MessageKind; from: SenderDto; device: string | null; to: SenderDto | null;
  createdAt: number; code: string; text: string | null;
  myState: ReadState | null; recipientState: ReadState | null; recipients: SenderDto[] | null;
};
export type MeResponse = { user: UserDto; onlineTimeoutMinutes: number; roomHistoryMax: number };
export type UsersResponse = { users: UserDto[] };
export type InviteResponse = { user: UserDto; inviteLink: string };
export type SummaryListResponse = { messages: MessageSummaryDto[]; more: boolean; unread: number };
export type MessageListResponse = { messages: MessageDto[]; more: boolean };
export type SendDirectBody = { to: number; code: string; text: string | null; device: string | null; tx: string };

export const PING = "ping";
export const PONG = "pong";
export const SYM_MAX_BYTES = 256;
export const MSG_MAX_BYTES = 8192;
export const SYM_MAX_CHARS = 64;
export const CLOSE_REMOVED = 4403;
export const CLOSE_RATE = 4429;
export const CLOSE_FULL = 4503;
export const PAGE_SIZE = 50;
// The room's interval still lets a slow loop save thousands a day, each a row per member, against the Free plan's daily writes.
export const DAILY_SAVE_LIMIT = 1000;

export type RoomEntry = { c: string; u: number; d: string };
export type SymFrame = { t: "sym"; tx: string; s: string };
export type MsgFrame = { t: "msg"; tx: string; code: string; text: string | null };
export type ClientFrame = SymFrame | MsgFrame;
export type ServerFrame =
  | { t: "hello"; you: number; self: string; room: RoomEntry[] }
  | { t: "room"; room: RoomEntry[] }
  | { t: "sym"; c: string; from: number; d: string; tx: string; s: string }
  | { t: "msg"; c: string; from: number; d: string; tx: string; id: number; code: string; text: string | null; at: number }
  | { t: "err"; tx: string; error: ErrorCode; field?: string };

type Fields = Record<string, unknown>;

const TX_PATTERN = /^[a-z0-9]{8,16}$/;
const SYMBOLS_PATTERN = /^[.\- /]+$/;
const ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  "unauthenticated", "bad_origin", "not_member", "forbidden",
  "not_found", "invalid", "conflict", "rate_limited", "daily_limit",
]);
const encoder = new TextEncoder();

export function isValidTx(tx: unknown): tx is string {
  return typeof tx === "string" && TX_PATTERN.test(tx);
}

function isSymbols(value: unknown): value is string {
  return typeof value === "string" && value.length <= SYM_MAX_CHARS && SYMBOLS_PATTERN.test(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && ERROR_CODES.has(value);
}

function asFields(value: unknown): Fields | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : null;
}

function decode(raw: string): Fields | null {
  try {
    return asFields(JSON.parse(raw));
  } catch {
    return null;
  }
}

function roomEntries(value: unknown): RoomEntry[] | null {
  if (!Array.isArray(value)) return null;
  const entries: RoomEntry[] = [];
  for (const entry of value) {
    const fields = asFields(entry);
    if (fields === null) return null;
    const { c, u, d } = fields;
    if (typeof c !== "string" || !isInteger(u) || typeof d !== "string") return null;
    entries.push({ c, u, d });
  }
  return entries;
}

export function parseClientFrame(raw: string): ClientFrame | null {
  // Bytes, not characters, because the limits bound what the Station buffers and stores.
  const bytes = encoder.encode(raw).length;
  if (bytes > MSG_MAX_BYTES) return null;
  const fields = decode(raw);
  if (fields === null) return null;
  const { t, tx, s, code, text } = fields;
  if (!isValidTx(tx)) return null;
  if (t === "sym") return bytes <= SYM_MAX_BYTES && isSymbols(s) ? { t: "sym", tx, s } : null;
  if (t === "msg") return typeof code === "string" && isText(text) ? { t: "msg", tx, code, text } : null;
  return null;
}

export function parseServerFrame(raw: string): ServerFrame | null {
  const fields = decode(raw);
  if (fields === null) return null;
  const { t, you, self, room, c, from, d, tx, s, id, code, text, at, error, field } = fields;

  if (t === "hello") {
    const entries = roomEntries(room);
    return isInteger(you) && typeof self === "string" && entries !== null
      ? { t: "hello", you, self, room: entries }
      : null;
  }
  if (t === "room") {
    const entries = roomEntries(room);
    return entries !== null ? { t: "room", room: entries } : null;
  }
  if (t === "err") {
    if (!isValidTx(tx) || !isErrorCode(error)) return null;
    if (field === undefined) return { t: "err", tx, error };
    return typeof field === "string" ? { t: "err", tx, error, field } : null;
  }

  if (typeof c !== "string" || !isInteger(from) || typeof d !== "string" || !isValidTx(tx)) return null;
  if (t === "sym") return isSymbols(s) ? { t: "sym", c, from, d, tx, s } : null;
  if (t === "msg") {
    return isInteger(id) && typeof code === "string" && isText(text) && isInteger(at)
      ? { t: "msg", c, from, d, tx, id, code, text, at }
      : null;
  }
  return null;
}
