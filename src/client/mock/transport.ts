import { checkMessage, codeToWords, glyphCount, wordsToCode } from "../../shared/code";
import { parseText } from "../../shared/morse";
import {
  PAGE_SIZE, PING, PONG, isValidTx, parseClientFrame,
  type ErrorCode, type MessageDto, type MessageKind, type MessageSummaryDto, type RoomEntry,
  type SenderDto, type ServerFrame, type UserDto, type UserStatus,
} from "../../shared/protocol";
import { timing } from "../../shared/timing";
import { normalizeCallsign, normalizeEmail, parseNickname } from "../../shared/validation";
import type { RawResponse, SocketLike, Transport } from "../net/transport";
import { BASE, now } from "./clock";

// test/unit/client/bundle.test.ts looks for this string; the production bundle must never contain it.
const MARKER = "SEEDUBYA_MOCK_BACKEND";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const ADMIN_EMAILS = ["you@example.com", "dad@example.com"];
const ONLINE_TIMEOUT_MINUTES = 10;
const ROOM_HISTORY_MAX = 200;
const ME = 7;
const SIM = 9;
const SIM_CONN = "shack1";
const INVITE_LINK = "https://cw.example.com/";
const SIM_REPLIES = ["R R TU <SK>", "FB OM GM <SK>", "UR RST 5NN <SK>", "TNX 73 <SK>"];

type UserRow = { id: number; username: string; callsign: string | null; status: UserStatus; lastActiveAt: number | null };
type MessageRow = {
  id: number; kind: MessageKind; fromUser: number; device: string | null; createdAt: number; code: string; text: string | null; tx?: string;
};
type RecipientRow = { messageId: number; userId: number; readAt: number | null; firstUnmaskedAt: number | null };
type MockSocket = SocketLike & { conn: string; device: string; open: boolean; closed: boolean };
type Target = { id: number; read: boolean };

function scenario(): "not-invited" | "session-expired" | "" {
  if (location.hash.startsWith("#/not-invited")) return "not-invited";
  if (location.hash.startsWith("#/session-expired")) return "session-expired";
  return "";
}

function connMode(): string {
  return /[?&]conn=(connecting|reconnecting|stopped)/.exec(location.hash)?.[1] ?? "";
}

const typed = (text: string): { code: string; text: string } => ({ code: wordsToCode(parseText(text).words), text });

const you: UserRow = { id: ME, username: "you@example.com", callsign: "N0CALL", status: "active", lastActiveAt: BASE };
if (location.hash.startsWith("#/welcome")) you.callsign = null;
const users: UserRow[] = [
  you,
  { id: SIM, username: "dad@example.com", callsign: "N1CALL", status: "active", lastActiveAt: BASE - 2 * MIN },
  { id: 11, username: "aunt@example.com", callsign: "N2CALL", status: "active", lastActiveAt: BASE - 3 * MIN },
  { id: 12, username: "cousin@example.com", callsign: "N3CALL", status: "active", lastActiveAt: BASE - 2 * HOUR },
  { id: 14, username: "friend@example.com", callsign: null, status: "invited", lastActiveAt: null },
];

const messages: MessageRow[] = [];
const recipients: RecipientRow[] = [];
function seed(row: MessageRow, to: Array<{ id: number; readAt?: number; unmaskedAt?: number }>): void {
  messages.push(row);
  for (const r of to) recipients.push({ messageId: row.id, userId: r.id, readAt: r.readAt ?? null, firstUnmaskedAt: r.unmaskedAt ?? null });
}
seed({ id: 398, kind: "direct", fromUser: ME, device: "Phone", createdAt: BASE - DAY - 2 * HOUR, ...typed("GM OM <SK>") },
  [{ id: SIM, readAt: BASE - DAY - HOUR + 31 * MIN, unmaskedAt: BASE - DAY - HOUR + 40 * MIN }]);
seed({ id: 399, kind: "room", fromUser: ME, device: "Laptop", createdAt: BASE - 5 * DAY + 9 * HOUR, ...typed("CQ CQ DE N0CALL <SK>") },
  [{ id: SIM, readAt: BASE - 5 * DAY + 9 * HOUR }, { id: 11, readAt: BASE - 5 * DAY + 9 * HOUR }, { id: 12 }]);
seed({ id: 400, kind: "direct", fromUser: ME, device: "Laptop", createdAt: BASE - 5 * DAY + 10 * HOUR, ...typed("TEST <SK>") },
  [{ id: ME, readAt: BASE - 5 * DAY + 10 * HOUR }]);
seed({ id: 404, kind: "room", fromUser: SIM, device: "Shack", createdAt: BASE - DAY + HOUR, code: "--. -- / --- -- / ...-.-", text: null },
  [{ id: ME, readAt: BASE - DAY + HOUR }, { id: 11 }, { id: 12 }]);
seed({ id: 405, kind: "room", fromUser: SIM, device: "Shack", createdAt: BASE - 80 * MIN,
  code: "-.-. --.- / -.-. --.-- / -.. . / -. .---- -.-. .- .-.. .-.. / ...-.-", text: null }, [{ id: ME }, { id: 11 }, { id: 12 }]);
seed({ id: 406, kind: "direct", fromUser: SIM, device: "Shack", createdAt: BASE - 48 * MIN, ...typed("GM OM HW ARE U? <SK>") }, [{ id: ME }]);

// #/inbox?history=long adds older messages so every list runs past one page; the default stays the prototype's sample data.
if (/[?&]history=long/.test(location.hash)) {
  for (let n = 0; n < 390; n += 1) {
    const at = BASE - 6 * DAY - (390 - n) * 30 * MIN;
    const body = typed(`QSO ${n + 1} <SK>`);
    const slot = n % 5;
    const read = n % 3 === 0 ? {} : { readAt: at + MIN };
    if (slot === 0) seed({ id: n + 1, kind: "direct", fromUser: ME, device: "Laptop", createdAt: at, ...body }, [{ id: SIM, readAt: at + MIN }]);
    else if (slot === 1) seed({ id: n + 1, kind: "direct", fromUser: SIM, device: "Shack", createdAt: at, ...body }, [{ id: ME, ...read }]);
    else if (n % 2 === 0) seed({ id: n + 1, kind: "room", fromUser: SIM, device: "Shack", createdAt: at, ...body }, [{ id: ME, ...read }, { id: 11 }]);
    else seed({ id: n + 1, kind: "room", fromUser: ME, device: "Laptop", createdAt: at, ...body }, [{ id: SIM, readAt: at }, { id: 11 }]);
  }
}

let nextId = 500;
let connSeq = 0;
let simReplyIndex = 0;
let simTxSeq = 0;
const sockets = new Set<MockSocket>();
const dropped = new Set<string>();
const virtualRoom: RoomEntry[] = [{ c: SIM_CONN, u: SIM, d: "Shack" }, { c: "laptop1", u: ME, d: "Laptop" }];

const user = (id: number): UserRow | null => users.find((u) => u.id === id) ?? null;
const isAdmin = (u: UserRow): boolean => ADMIN_EMAILS.includes(u.username);
const senderOf = (id: number): SenderDto => {
  const u = user(id);
  return { id, username: u?.username ?? "", callsign: u?.callsign ?? null };
};
const roomList = (): RoomEntry[] => [
  ...[...sockets].filter((s) => s.open).map((s) => ({ c: s.conn, u: ME, d: s.device })),
  ...virtualRoom,
];
const inRoom = (id: number): number => roomList().filter((e) => e.u === id).length;
const isOnline = (u: UserRow): boolean =>
  u.status === "active" && (inRoom(u.id) > 0 || (u.lastActiveAt !== null && now() - u.lastActiveAt < ONLINE_TIMEOUT_MINUTES * MIN));
const userJson = (u: UserRow): UserDto => ({
  id: u.id, username: u.username, callsign: u.callsign, status: u.status, isAdmin: isAdmin(u),
  lastActiveAt: u.lastActiveAt, online: isOnline(u), inRoom: inRoom(u.id),
});
const touch = (id: number): void => {
  const u = user(id);
  if (u && (u.lastActiveAt === null || now() - u.lastActiveAt > MIN)) u.lastActiveAt = now();
};
const recFor = (messageId: number, userId: number): RecipientRow | null =>
  recipients.find((r) => r.messageId === messageId && r.userId === userId) ?? null;
const recsOf = (messageId: number): RecipientRow[] => recipients.filter((r) => r.messageId === messageId);
const sentWithTx = (tx: string): MessageRow | null => messages.find((m) => m.fromUser === ME && m.tx === tx) ?? null;

function messageJson(m: MessageRow): MessageDto {
  const mine = recFor(m.id, ME);
  const rs = recsOf(m.id);
  const first = rs[0];
  const direct = m.kind === "direct";
  return {
    id: m.id, kind: m.kind, from: senderOf(m.fromUser), device: m.device,
    to: direct && first ? senderOf(first.userId) : null,
    createdAt: m.createdAt, code: m.code, text: m.text,
    myState: mine ? { readAt: mine.readAt, firstUnmaskedAt: mine.firstUnmaskedAt } : null,
    recipientState: direct && m.fromUser === ME && first ? { readAt: first.readAt, firstUnmaskedAt: first.firstUnmaskedAt } : null,
    recipients: direct ? null : rs.map((r) => senderOf(r.userId)),
  };
}

function summaryJson(m: MessageRow): MessageSummaryDto {
  const mine = recFor(m.id, ME);
  return {
    id: m.id, kind: m.kind, from: senderOf(m.fromUser), device: m.device, createdAt: m.createdAt,
    length: glyphCount(codeToWords(m.code) ?? []), read: mine !== null && mine.readAt !== null, firstUnmaskedAt: mine?.firstUnmaskedAt ?? null,
  };
}

const reply = (status: number, body: unknown = null): RawResponse => ({ status, body: structuredClone(body) });
const fail = (status: number, error: ErrorCode, extra: Record<string, string> = {}): RawResponse => reply(status, { error, ...extra });
const asRecord = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const blankToNull = (v: unknown): unknown => (v === "" || v === undefined ? null : v);

function page<T>(rows: MessageRow[], before: number | null, map: (m: MessageRow) => T): { messages: T[]; more: boolean } {
  const older = rows.filter((m) => before === null || m.id < before).sort((a, b) => b.id - a.id);
  return { messages: older.slice(0, PAGE_SIZE).map(map), more: older.length > PAGE_SIZE };
}

function storeMessage(
  kind: MessageKind, fromUser: number, device: string | null, code: string, text: string | null, to: Target[], tx?: string,
): MessageRow {
  const row: MessageRow = { id: nextId++, kind, fromUser, device, createdAt: now(), code, text, tx };
  messages.push(row);
  for (const t of to) recipients.push({ messageId: row.id, userId: t.id, readAt: t.read ? now() : null, firstUnmaskedAt: null });
  return row;
}

const roomTargets = (sender: number): Target[] =>
  users.filter((u) => u.status === "active" && u.id !== sender).map((u) => ({ id: u.id, read: inRoom(u.id) > 0 }));

function nextReply(): string {
  const text = SIM_REPLIES[simReplyIndex % SIM_REPLIES.length] ?? "TNX 73 <SK>";
  simReplyIndex += 1;
  return text;
}

function deliver(s: MockSocket, frame: ServerFrame): void {
  setTimeout(() => s.onmessage?.(JSON.stringify(frame)), 0);
}

function broadcast(frame: ServerFrame, except?: MockSocket): void {
  for (const s of sockets) if (s !== except && s.open) deliver(s, frame);
}

function simDirectReply(): void {
  const { code, text } = typed(nextReply());
  setTimeout(() => {
    storeMessage("direct", SIM, "Shack", code, text, [{ id: ME, read: false }]);
    const sim = user(SIM);
    if (sim) sim.lastActiveAt = now();
  }, 4000);
}

function simTransmit(text: string, delayMs: number): void {
  const words = parseText(text).words;
  const code = wordsToCode(words);
  simTxSeq += 1;
  const tx = `simtx${String(simTxSeq).padStart(3, "0")}`;
  const unitMs = timing({ charWpm: 18, overallWpm: 18 }).unit * 1000;
  const events: Array<[number, string]> = [];
  let t = delayMs;
  words.forEach((word, wi) => {
    word.forEach((glyph, gi) => {
      [...glyph.code].forEach((s, si) => {
        t += (s === "-" ? 3 : 1) * unitMs;
        events.push([t, s]);
        if (si < glyph.code.length - 1) t += unitMs;
      });
      t += 3 * unitMs;
      events.push([t, " "]);
      if (gi === word.length - 1 && wi < words.length - 1) {
        t += 4 * unitMs;
        events.push([t, "/"]);
      }
    });
  });
  for (const [at, s] of events) setTimeout(() => broadcast({ t: "sym", c: SIM_CONN, from: SIM, d: "Shack", tx, s }), at);
  setTimeout(() => {
    const row = storeMessage("room", SIM, "Shack", code, null, roomTargets(SIM));
    broadcast({ t: "msg", c: SIM_CONN, from: SIM, d: "Shack", tx, id: row.id, code, text: null, at: row.createdAt });
  }, t + 50);
}

async function request(method: string, path: string, body?: unknown): Promise<RawResponse> {
  const sc = scenario();
  if (sc === "session-expired") return reply(401);
  if (sc === "not-invited") {
    return method === "GET" && path === "/api/me" ? fail(403, "not_member", { username: "stranger@example.com" }) : fail(403, "not_member");
  }
  const url = new URL(path, location.origin);
  const p = url.pathname;
  const input = asRecord(body);
  let m: RegExpExecArray | null;
  touch(ME);

  if (method === "GET" && p === "/api/me") {
    return reply(200, { user: userJson(you), onlineTimeoutMinutes: ONLINE_TIMEOUT_MINUTES, roomHistoryMax: ROOM_HISTORY_MAX });
  }
  if (method === "PUT" && p === "/api/me/callsign") {
    const callsign = normalizeCallsign(input["callsign"]);
    if (callsign === null) return fail(400, "invalid", { field: "callsign" });
    if (users.some((u) => u.id !== ME && u.callsign === callsign)) return fail(409, "conflict", { field: "callsign" });
    you.callsign = callsign;
    return reply(200, { user: userJson(you) });
  }
  if (method === "POST" && p === "/api/activity") return reply(204);
  if (method === "GET" && p === "/api/users") {
    return reply(200, { users: users.filter((u) => u.status === "active" || isAdmin(you)).map(userJson) });
  }
  if (method === "POST" && p === "/api/users") {
    if (!isAdmin(you)) return fail(403, "forbidden");
    const email = normalizeEmail(input["email"]);
    if (email === null) return fail(400, "invalid", { field: "email" });
    let row = users.find((u) => u.username === email);
    if (row && row.status !== "removed") return fail(409, "conflict", { field: "email" });
    if (row) row.status = "invited";
    else {
      row = { id: Math.max(...users.map((u) => u.id)) + 1, username: email, callsign: null, status: "invited", lastActiveAt: null };
      users.push(row);
    }
    return reply(201, { user: userJson(row), inviteLink: INVITE_LINK });
  }
  if (method === "POST" && (m = /^\/api\/users\/(\d+)\/remove$/.exec(p))) {
    if (!isAdmin(you)) return fail(403, "forbidden");
    const row = user(Number(m[1]));
    if (!row) return fail(404, "not_found");
    if (isAdmin(row)) return fail(403, "forbidden");
    row.status = "removed";
    return reply(200, { user: userJson(row) });
  }
  if (method === "GET" && p === "/api/messages") {
    const raw = url.searchParams.get("before");
    const before = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
    const box = url.searchParams.get("box");
    // older=fail in the hash makes every older page fail, to show the inline failure and its RETRY.
    if (before !== null && /[?&]older=fail/.test(location.hash)) return { failed: true };
    if (box === "inbox") {
      const unread = recipients.filter((r) => r.userId === ME && r.readAt === null).length;
      return reply(200, { ...page(messages.filter((x) => recFor(x.id, ME)), before, summaryJson), unread });
    }
    if (box === "sent") return reply(200, page(messages.filter((x) => x.fromUser === ME), before, messageJson));
    if (box === "room") {
      return reply(200, page(messages.filter((x) => x.kind === "room" && (x.fromUser === ME || recFor(x.id, ME))), before, messageJson));
    }
    return fail(400, "invalid", { field: "box" });
  }
  if (method === "POST" && p === "/api/messages") {
    const tx = input["tx"];
    if (!isValidTx(tx)) return fail(400, "invalid", { field: "tx" });
    const saved = sentWithTx(tx);
    if (saved) return reply(201, { message: messageJson(saved) });
    const to = user(Number(input["to"]));
    if (!to || to.status !== "active") return fail(400, "invalid", { field: "to" });
    const text = blankToNull(input["text"]);
    const check = checkMessage(input["code"], text);
    if (!check.ok) return fail(400, "invalid", { field: check.field });
    const device = parseNickname(blankToNull(input["device"]));
    if (!device.ok) return fail(400, "invalid", { field: "device" });
    const row = storeMessage("direct", ME, device.value, String(input["code"]), typeof text === "string" ? text : null, [{ id: to.id, read: false }], tx);
    if (to.id === SIM) simDirectReply();
    return reply(201, { message: messageJson(row) });
  }
  if (method === "POST" && (m = /^\/api\/messages\/(\d+)\/open$/.exec(p))) {
    const id = Number(m[1]);
    const row = messages.find((x) => x.id === id) ?? null;
    const mine = row ? recFor(row.id, ME) : null;
    if (!row || (!mine && row.fromUser !== ME)) return fail(404, "not_found");
    if (mine && mine.readAt === null) mine.readAt = now();
    return reply(200, { message: messageJson(row) });
  }
  if (method === "POST" && (m = /^\/api\/messages\/(\d+)\/unmask$/.exec(p))) {
    const mine = recFor(Number(m[1]), ME);
    if (!mine) return fail(404, "not_found");
    if (mine.firstUnmaskedAt === null) mine.firstUnmaskedAt = now();
    return reply(200, { firstUnmaskedAt: mine.firstUnmaskedAt });
  }
  return fail(404, "not_found");
}

function shut(s: MockSocket, code: number): void {
  if (s.closed) return;
  const wasOpen = s.open;
  s.open = false;
  s.closed = true;
  sockets.delete(s);
  if (wasOpen) broadcast({ t: "room", room: roomList() });
  setTimeout(() => s.onclose?.(code), 0);
}

function receive(s: MockSocket, data: string): void {
  if (!s.open) return;
  if (data === PING) {
    setTimeout(() => s.onmessage?.(PONG), 20);
    return;
  }
  const frame = parseClientFrame(data);
  if (!frame) return;
  touch(ME);
  if (frame.t === "sym") {
    broadcast({ t: "sym", c: s.conn, from: ME, d: s.device, tx: frame.tx, s: frame.s }, s);
    return;
  }
  const saved = sentWithTx(frame.tx);
  if (saved) {
    deliver(s, { t: "msg", c: s.conn, from: ME, d: saved.device ?? "", tx: frame.tx, id: saved.id, code: saved.code, text: saved.text, at: saved.createdAt });
    return;
  }
  const check = checkMessage(frame.code, frame.text);
  if (!check.ok) {
    deliver(s, { t: "err", tx: frame.tx, error: "invalid", field: check.field });
    return;
  }
  // drop=unsaved or drop=saved in the hash drops the socket before the first echo of each tx, without or after saving it.
  const drop = dropped.has(frame.tx) ? undefined : /[?&]drop=(unsaved|saved)/.exec(location.hash)?.[1];
  if (drop !== undefined) dropped.add(frame.tx);
  if (drop === "unsaved") return shut(s, 1006);
  const row = storeMessage("room", ME, s.device || null, frame.code, frame.text, roomTargets(ME), frame.tx);
  if (drop === "saved") return shut(s, 1006);
  broadcast({ t: "msg", c: s.conn, from: ME, d: s.device, tx: frame.tx, id: row.id, code: row.code, text: row.text, at: row.createdAt });
  simTransmit(nextReply(), 1800);
}

function connect(path: string): SocketLike {
  const nick = parseNickname(new URL(path, location.origin).searchParams.get("device"));
  connSeq += 1;
  const s: MockSocket = {
    conn: `q${connSeq}`,
    device: nick.ok && nick.value !== null ? nick.value : "",
    open: false,
    closed: false,
    onopen: null,
    onmessage: null,
    onclose: null,
    send: (data) => receive(s, data),
    close: (code) => shut(s, code ?? 1000),
  };
  const mode = connMode();
  if (mode === "stopped") setTimeout(() => shut(s, 4429), 200);
  else if (mode === "reconnecting") setTimeout(() => shut(s, 1006), 200);
  else if (mode !== "connecting") {
    setTimeout(() => {
      if (s.closed) return;
      s.open = true;
      sockets.add(s);
      touch(ME);
      s.onopen?.();
      deliver(s, { t: "hello", you: ME, self: s.conn, room: roomList() });
      broadcast({ t: "room", room: roomList() }, s);
    }, 300);
  }
  return s;
}

export const transport: Transport & { readonly name: string } = { name: MARKER, request, connect };
