import { beforeEach, describe, expect, it } from "vitest";
import {
  MSG_MAX_BYTES,
  type MessageDto,
  type MessageListResponse,
  type SummaryListResponse,
  type UserDto,
} from "../../src/shared/protocol";
import { listMessages, openMessage, storeMessage, unmask } from "../../src/station/messages";
import { findUserById, type UserRow } from "../../src/station/users";
import { addMember, api, inStation, inviteOnly, resetStation, signIn, type ApiReply } from "./helpers";

const HI = ".... .. / ...-.-";
const GM = "--. -- / ...-.-";
const EMPTY_LIST = { status: 200, body: { messages: [], more: false } };
const EMPTY_INBOX = { status: 200, body: { messages: [], more: false, unread: 0 } };

let you: UserDto;
let dad: UserDto;
let friend: UserDto;

beforeEach(async () => {
  await resetStation();
  you = await signIn("you@example.com");
  dad = await signIn("dad@example.com");
  friend = await addMember("friend@example.com");
});

let sends = 0;

// Each call is a new draft, so each gets its own tx unless the test passes one.
function sendTo(from: string, to: number, patch: Record<string, unknown> = {}): Promise<ApiReply> {
  sends += 1;
  const tx = `draft${String(sends).padStart(7, "0")}`;
  return api(from, "POST", "/api/messages", { to, code: HI, text: "HI <SK>", device: "Phone", tx, ...patch });
}

function messageOf(reply: ApiReply): MessageDto {
  return (reply.body as { message: MessageDto }).message;
}

function sender(user: UserDto): { id: number; username: string; callsign: string | null } {
  return { id: user.id, username: user.username, callsign: user.callsign };
}

type Ids = { invited: number };

function requireRow(sql: SqlStorage, id: number): UserRow {
  const row = findUserById(sql, id);
  if (row === null) throw new Error(`no user ${id}`);
  return row;
}

function rowsReadBy(sql: SqlStorage, run: (counting: SqlStorage) => void): number {
  const cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[] = [];
  const counting = {
    exec: (query: string, ...bindings: unknown[]) => {
      const cursor = sql.exec(query, ...bindings);
      cursors.push(cursor);
      return cursor;
    },
  } as unknown as SqlStorage;
  run(counting);
  return cursors.reduce((sum, cursor) => sum + cursor.rowsRead, 0);
}

type Stored = { id: number; from: number; kind: "direct" | "room"; to: number[]; createdAt: number };

// Every member sends, both kinds are present and some room messages skip you as if sent before you joined.
function storeMixedHistory(sql: SqlStorage, count: number): Stored[] {
  const members = [you.id, dad.id, friend.id];
  return Array.from({ length: count }, (_, n) => {
    const from = members[n % 3]!;
    const kind = n % 2 === 0 ? "room" : "direct";
    const to = kind === "direct"
      ? [n % 4 === 1 ? you.id : dad.id]
      : members.filter((id) => id !== from && !(n % 7 === 0 && id === you.id));
    const id = storeMessage(sql, {
      from, kind, content: { code: HI, text: null }, device: null, tx: null,
      recipients: to.map((userId) => ({ userId, read: false })),
    }, 1_000 + n);
    return { id, from, kind, to, createdAt: 1_000 + n };
  });
}

const VISIBLE_TO_YOU = {
  sent: (message: Stored) => message.from === you.id,
  room: (message: Stored) => message.kind === "room" && (message.from === you.id || message.to.includes(you.id)),
};

describe("sending", () => {
  it.each([
    { name: "typed", patch: {}, code: HI, text: "HI <SK>", device: "Phone" },
    { name: "keyed", patch: { code: GM, text: null, device: null }, code: GM, text: null, device: null },
    { name: "empty-string text and device", patch: { text: "", device: "" }, code: HI, text: null, device: null },
    { name: "missing text and device", patch: { text: undefined, device: undefined }, code: HI, text: null, device: null },
    { name: "padded device", patch: { device: "  Shack  " }, code: HI, text: "HI <SK>", device: "Shack" },
  ])("stores a direct message with $name", async ({ patch, code, text, device }) => {
    expect(await sendTo("you@example.com", dad.id, patch)).toEqual({
      status: 201,
      body: {
        message: {
          id: expect.any(Number),
          kind: "direct",
          from: sender(you),
          device,
          to: sender(dad),
          createdAt: expect.any(Number),
          code,
          text,
          myState: null,
          recipientState: { readAt: null, firstUnmaskedAt: null },
          recipients: null,
        },
      },
    });
  });

  it.each([
    { name: "a missing recipient", patch: () => ({ to: undefined }), field: "to" },
    { name: "a recipient id given as a string", patch: () => ({ to: String(dad.id) }), field: "to" },
    { name: "an unknown recipient", patch: () => ({ to: 999_999 }), field: "to" },
    { name: "an invited recipient", patch: (ids: Ids) => ({ to: ids.invited }), field: "to" },
    { name: "a removed recipient", patch: () => ({ to: friend.id }), field: "to" },
    { name: "an invalid code", patch: () => ({ code: "..x", text: null }), field: "code" },
    { name: "a code that does not end with <SK>", patch: () => ({ code: ".... ..", text: null }), field: "code" },
    { name: "a code that is only <SK>", patch: () => ({ code: "...-.-", text: null }), field: "code" },
    { name: "a code over 500 glyphs", patch: () => ({ code: `${Array.from({ length: 500 }, () => ".").join(" ")} ...-.-`, text: null }), field: "code" },
    { name: "a code over 4000 characters", patch: () => ({ code: `${Array.from({ length: 444 }, () => "--------").join(" ")} ...-.-`, text: null }), field: "code" },
    { name: "a code that is not a string", patch: () => ({ code: 5, text: null }), field: "code" },
    { name: "text that does not parse", patch: () => ({ text: "HI # <SK>" }), field: "text" },
    { name: "text that does not match its code", patch: () => ({ text: "HO <SK>" }), field: "text" },
    { name: "text that is not a string", patch: () => ({ text: 5 }), field: "text" },
    { name: "a device with a disallowed character", patch: () => ({ device: "Phone!" }), field: "device" },
    { name: "a device over 16 characters", patch: () => ({ device: "ABCDEFGHIJKLMNOPQ" }), field: "device" },
    { name: "a missing tx", patch: () => ({ tx: undefined }), field: "tx" },
    { name: "a tx in capitals", patch: () => ({ tx: "K3F9A1B2C4D5" }), field: "tx" },
  ])("refuses $name and stores nothing", async ({ patch, field }) => {
    const invited = await inviteOnly("stranger@example.com");
    await api("you@example.com", "POST", `/api/users/${friend.id}/remove`);
    expect(await sendTo("you@example.com", dad.id, patch({ invited: invited.id }))).toEqual({
      status: 400,
      body: { error: "invalid", field },
    });
    expect(await api("you@example.com", "GET", "/api/messages?box=sent")).toEqual(EMPTY_LIST);
  });

  it.each([
    { name: "accepts typed text at", bytes: MSG_MAX_BYTES, status: 201, stored: true, body: expect.objectContaining({ message: expect.anything() }) },
    { name: "refuses typed text one byte over", bytes: MSG_MAX_BYTES + 1, status: 400, stored: false, body: { error: "invalid", field: "text" } },
  ])("$name the size cap, however much of it is spacing", async ({ bytes, status, stored, body }) => {
    const text = `HI${" ".repeat(bytes - "HI<SK>".length)}<SK>`;
    expect(new TextEncoder().encode(text).length).toBe(bytes);
    const reply = await sendTo("you@example.com", dad.id, { text });
    expect(reply.status).toBe(status);
    expect(reply.body).toEqual(body);
    const sent = (await api("you@example.com", "GET", "/api/messages?box=sent")).body as { messages: MessageDto[] };
    expect(sent.messages.map((m) => m.text)).toEqual(stored ? [text] : []);
  });

  it.each([
    { name: "the same draft", patch: () => ({}) },
    { name: "the same tx with other content and recipient", patch: () => ({ to: you.id, code: GM, text: null }) },
  ])("answers a retry of $name with the message already saved and stores one", async ({ patch }) => {
    const first = await sendTo("you@example.com", dad.id, { tx: "k3f9a1b2c4d5" });
    const retry = await sendTo("you@example.com", dad.id, { tx: "k3f9a1b2c4d5", ...patch() });
    expect(first.status).toBe(201);
    expect(retry).toEqual(first);
    const sent = (await api("you@example.com", "GET", "/api/messages?box=sent")).body as { messages: MessageDto[] };
    expect(sent.messages.map((m) => m.id)).toEqual([messageOf(first).id]);
  });

  it("stores the same tx from two members as two messages", async () => {
    const mine = messageOf(await sendTo("you@example.com", dad.id, { tx: "k3f9a1b2c4d5" }));
    const theirs = messageOf(await sendTo("dad@example.com", you.id, { tx: "k3f9a1b2c4d5" }));
    expect(theirs.id).not.toBe(mine.id);
    expect(theirs.from.id).toBe(dad.id);
  });

  it.each([
    { method: "GET", path: "/api/messages?box=inbox" },
    { method: "POST", path: "/api/messages" },
    { method: "POST", path: "/api/messages/1/open" },
    { method: "POST", path: "/api/messages/1/unmask" },
  ])("refuses a stranger on $method $path", async ({ method, path }) => {
    expect(await api("stranger@example.com", method, path)).toEqual({ status: 403, body: { error: "not_member" } });
  });
});

describe("lists", () => {
  it("shows a received message in the inbox without its code or text, and only to its recipient", async () => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    expect(await api("dad@example.com", "GET", "/api/messages?box=inbox")).toEqual({
      status: 200,
      body: {
        messages: [{
          id: sent.id, kind: "direct", from: sender(you), device: "Phone",
          createdAt: sent.createdAt, length: 3, read: false, firstUnmaskedAt: null,
        }],
        more: false,
        unread: 1,
      },
    });
    expect(await api("friend@example.com", "GET", "/api/messages?box=inbox")).toEqual(EMPTY_INBOX);
  });

  it("shows a sent message with its code, text and the recipient's state", async () => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    expect(await api("you@example.com", "GET", "/api/messages?box=sent")).toEqual({
      status: 200,
      body: { messages: [sent], more: false },
    });
  });

  it("puts a message to yourself in both lists, unread in the inbox", async () => {
    const sent = messageOf(await sendTo("you@example.com", you.id));
    const inbox = (await api("you@example.com", "GET", "/api/messages?box=inbox")).body as SummaryListResponse;
    expect(inbox.messages.map((m) => [m.id, m.read])).toEqual([[sent.id, false]]);
    const outbox = (await api("you@example.com", "GET", "/api/messages?box=sent")).body as { messages: MessageDto[] };
    expect(outbox.messages.map((m) => m.id)).toEqual([sent.id]);
    expect(sent.myState).toEqual({ readAt: null, firstUnmaskedAt: null });
    expect(sent.recipientState).toEqual({ readAt: null, firstUnmaskedAt: null });
  });

  it("keeps a removed member's messages", async () => {
    await sendTo("friend@example.com", you.id);
    await api("you@example.com", "POST", `/api/users/${friend.id}/remove`);
    expect(await api("you@example.com", "GET", "/api/messages?box=inbox")).toMatchObject({
      status: 200,
      body: { messages: [{ from: sender(friend) }] },
    });
  });

  it.each([
    { name: "a missing box", query: "", field: "box" },
    { name: "an unknown box", query: "?box=trash", field: "box" },
    { name: "a before that is not a number", query: "?box=inbox&before=abc", field: "before" },
    { name: "a before of zero", query: "?box=inbox&before=0", field: "before" },
    { name: "a before that is not whole", query: "?box=sent&before=1.5", field: "before" },
    { name: "a before in hex", query: "?box=inbox&before=0x10", field: "before" },
    { name: "a before in exponent form", query: "?box=room&before=1e3", field: "before" },
  ])("refuses $name", async ({ query, field }) => {
    expect(await api("you@example.com", "GET", `/api/messages${query}`)).toEqual({
      status: 400,
      body: { error: "invalid", field },
    });
  });

  it.each([
    { box: "inbox", kind: "direct", reader: "dad@example.com" },
    { box: "sent", kind: "direct", reader: "you@example.com" },
    { box: "room", kind: "room", reader: "dad@example.com" },
  ] as const)("pages the $box by id, newest first, with before", async ({ box, kind, reader }) => {
    const ids = await inStation((sql) =>
      Array.from({ length: 52 }, (_, n) =>
        storeMessage(sql, {
          from: you.id, kind, content: { code: HI, text: null }, device: null, tx: null,
          recipients: [{ userId: dad.id, read: false }],
        }, 1_000 + n),
      ),
    );
    const newestFirst = [...ids].reverse();
    const first = (await api(reader, "GET", `/api/messages?box=${box}`)).body as { messages: Array<{ id: number }>; more: boolean };
    expect(first.messages.map((m) => m.id)).toEqual(newestFirst.slice(0, 50));
    expect(first.more).toBe(true);
    const second = (await api(reader, "GET", `/api/messages?box=${box}&before=${newestFirst[49]}`)).body as { messages: Array<{ id: number }>; more: boolean };
    expect(second.messages.map((m) => m.id)).toEqual(newestFirst.slice(50));
    expect(second.more).toBe(false);
  });

  it("pages an inbox mixed with other members' mail by id, newest first, keeping each row's state", async () => {
    const mine = await inStation((sql) => {
      const ids: number[] = [];
      for (let n = 0; n < 72; n += 1) {
        const toDad = n % 4 !== 3;
        const id = storeMessage(sql, {
          from: n % 2 === 0 ? you.id : friend.id, kind: n % 5 === 0 ? "room" : "direct",
          content: { code: HI, text: null }, device: null, tx: null,
          recipients: toDad ? [{ userId: dad.id, read: n % 3 === 0 }] : [{ userId: you.id, read: false }],
        }, 1_000 + n);
        if (toDad) ids.push(id);
      }
      return ids;
    });
    const expected = [...mine].reverse();
    const first = (await api("dad@example.com", "GET", "/api/messages?box=inbox")).body as SummaryListResponse;
    const before = first.messages[49]?.id;
    const second = (await api("dad@example.com", "GET", `/api/messages?box=inbox&before=${before}`)).body as SummaryListResponse;
    expect([first.more, second.more]).toEqual([true, false]);
    expect([...first.messages, ...second.messages].map((m) => m.id)).toEqual(expected);
    expect(second.messages.map((m) => [m.from.id, m.kind, m.read, m.createdAt])).toEqual(
      expected.slice(50).map((id) => {
        const n = id - mine[0]!;
        return [n % 2 === 0 ? you.id : friend.id, n % 5 === 0 ? "room" : "direct", n % 3 === 0, 1_000 + n];
      }),
    );
  });

  // The unread total costs one row per unread message, so the bound holds for a long inbox that is mostly read.
  it("reads a bounded number of rows for an inbox page, however long the inbox", async () => {
    const rowsRead = await inStation((sql) => {
      for (let n = 0; n < 500; n += 1) {
        storeMessage(sql, {
          from: you.id, kind: "direct", content: { code: HI, text: null }, device: null, tx: null,
          recipients: [{ userId: dad.id, read: n % 50 !== 0 }],
        }, 1_000 + n);
      }
      return rowsReadBy(sql, (counting) => {
        const reply = listMessages(counting, requireRow(sql, dad.id), "inbox", null);
        expect(reply.body as SummaryListResponse).toMatchObject({ messages: expect.any(Array), unread: 10 });
        expect((reply.body as SummaryListResponse).messages).toHaveLength(50);
      });
    });
    expect(rowsRead).toBeLessThan(200);
  });

  it("counts every unread inbox message on every page, not only those on the page", async () => {
    await inStation((sql) => {
      for (let n = 0; n < 130; n += 1) {
        const mine = n % 5 !== 4;
        storeMessage(sql, {
          from: mine ? you.id : friend.id, kind: n % 3 === 0 ? "room" : "direct",
          content: { code: HI, text: null }, device: null, tx: null,
          recipients: mine ? [{ userId: dad.id, read: n % 4 === 0 }] : [{ userId: you.id, read: false }],
        }, 1_000 + n);
      }
    });
    // 104 messages reach dad, 26 of them read, so 78 are unread and only some fall on the first page.
    const first = (await api("dad@example.com", "GET", "/api/messages?box=inbox")).body as SummaryListResponse;
    const before = first.messages[49]?.id;
    const second = (await api("dad@example.com", "GET", `/api/messages?box=inbox&before=${before}`)).body as SummaryListResponse;
    expect(first.messages.filter((m) => !m.read).length).toBeLessThan(78);
    expect([first.unread, second.unread]).toEqual([78, 78]);
    const opened = first.messages.find((m) => !m.read)?.id;
    await api("dad@example.com", "POST", `/api/messages/${opened}/open`);
    expect(((await api("dad@example.com", "GET", "/api/messages?box=inbox")).body as SummaryListResponse).unread).toBe(77);
  });

  it("reads one row per unread message for the unread total, and none for read ones", async () => {
    const [allRead, sixtyUnread] = await inStation((sql) => {
      for (let n = 0; n < 300; n += 1) {
        storeMessage(sql, {
          from: you.id, kind: "direct", content: { code: HI, text: null }, device: null, tx: null,
          recipients: [{ userId: dad.id, read: true }, { userId: friend.id, read: false }],
        }, 1_000 + n);
      }
      const dadRow = requireRow(sql, dad.id);
      const listInbox = (unread: number) => rowsReadBy(sql, (counting) => {
        expect((listMessages(counting, dadRow, "inbox", null).body as SummaryListResponse).unread).toBe(unread);
      });
      const before = listInbox(0);
      sql.exec("UPDATE message_recipients SET read_at = NULL WHERE user_id = ? AND message_id <= 60", dad.id);
      return [before, listInbox(60)];
    });
    expect(allRead).toBeLessThan(200);
    expect(sixtyUnread - allRead).toBeLessThanOrEqual(61);
  });

  it.each(["sent", "room"] as const)("pages the %s box from a mixed history by id, newest first", async (box) => {
    const history = await inStation((sql) => storeMixedHistory(sql, 180));
    const expected = history.filter(VISIBLE_TO_YOU[box]).reverse();
    const first = (await api("you@example.com", "GET", `/api/messages?box=${box}`)).body as MessageListResponse;
    const before = first.messages[49]?.id;
    const second = (await api("you@example.com", "GET", `/api/messages?box=${box}&before=${before}`)).body as MessageListResponse;
    expect([first.more, second.more]).toEqual([true, false]);
    expect([...first.messages, ...second.messages].map((m) => [m.id, m.from.id, m.kind, m.createdAt])).toEqual(
      expected.map((m) => [m.id, m.from, m.kind, m.createdAt]),
    );
  });

  it.each(["sent", "room"] as const)("starts a %s page below a before that names any message", async (box) => {
    const history = await inStation((sql) => storeMixedHistory(sql, 180));
    const expected = history.filter(VISIBLE_TO_YOU[box]).reverse();
    // Clients only send ids from their own lists, but the cut must hold for any id, seen or not.
    const hidden = history.find((m, n) => n > 60 && !VISIBLE_TO_YOU.sent(m) && !VISIBLE_TO_YOU.room(m));
    if (hidden === undefined) throw new Error("no hidden message in the history");
    for (const before of [hidden.id, hidden.id + 1]) {
      const reply = (await api("you@example.com", "GET", `/api/messages?box=${box}&before=${before}`)).body as MessageListResponse;
      const below = expected.filter((m) => m.id < before);
      expect(reply.messages.map((m) => m.id)).toEqual(below.slice(0, 50).map((m) => m.id));
      expect(reply.more).toBe(below.length > 50);
    }
  });

  // Each bound covers a page's own reads, recipient lookups included, and sits well below a scan of the 600-message history.
  it.each([
    { box: "sent", bound: 300 },
    { box: "room", bound: 450 },
  ] as const)("reads a bounded number of rows for a $box page, however long the history", async ({ box, bound }) => {
    const rowsRead = await inStation((sql) => {
      storeMixedHistory(sql, 600);
      return rowsReadBy(sql, (counting) => {
        const reply = listMessages(counting, requireRow(sql, you.id), box, null);
        expect((reply.body as MessageListResponse).messages).toHaveLength(50);
      });
    });
    expect(rowsRead).toBeLessThan(bound);
  });

  it("leaves room messages the caller neither sent nor received out of the room box", async () => {
    await inStation((sql) =>
      storeMessage(sql, {
        from: you.id, kind: "room", content: { code: HI, text: null }, device: null, tx: null,
        recipients: [{ userId: dad.id, read: false }],
      }, 1_000),
    );
    expect(await api("friend@example.com", "GET", "/api/messages?box=room")).toEqual(EMPTY_LIST);
  });
});

describe("opening", () => {
  it("marks a message read when its recipient opens it", async () => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    expect(await api("dad@example.com", "POST", `/api/messages/${sent.id}/open`)).toMatchObject({
      status: 200,
      body: {
        message: {
          id: sent.id, code: HI, text: "HI <SK>",
          myState: { readAt: expect.any(Number), firstUnmaskedAt: null }, recipientState: null,
        },
      },
    });
    const inbox = (await api("dad@example.com", "GET", "/api/messages?box=inbox")).body as SummaryListResponse;
    expect(inbox.messages.map((m) => m.read)).toEqual([true]);
  });

  it("lets the sender open a message without marking it read", async () => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    expect(await api("you@example.com", "POST", `/api/messages/${sent.id}/open`)).toMatchObject({
      status: 200,
      body: { message: { id: sent.id, myState: null, recipientState: { readAt: null } } },
    });
  });

  it("keeps the first read time when the recipient opens a message again", async () => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    const [firstOpen, secondOpen] = await inStation((sql) => {
      const caller = requireRow(sql, dad.id);
      return [openMessage(sql, caller, sent.id, 5_000), openMessage(sql, caller, sent.id, 9_000)];
    });
    expect(firstOpen).toMatchObject({ body: { message: { myState: { readAt: 5_000 } } } });
    expect(secondOpen).toMatchObject({ body: { message: { myState: { readAt: 5_000 } } } });
    expect(await api("you@example.com", "POST", `/api/messages/${sent.id}/open`)).toMatchObject({
      body: { message: { recipientState: { readAt: 5_000 } } },
    });
  });

  it.each([
    { name: "a member who is neither sender nor recipient", email: "friend@example.com", offset: 0 },
    { name: "any member, for an id that does not exist", email: "you@example.com", offset: 1_000 },
  ])("answers not_found to $name", async ({ email, offset }) => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    expect(await api(email, "POST", `/api/messages/${sent.id + offset}/open`)).toEqual({
      status: 404,
      body: { error: "not_found" },
    });
  });
});

describe("unmasking", () => {
  it("records the first unmask for that recipient only", async () => {
    const id = await inStation((sql) =>
      storeMessage(sql, {
        from: you.id, kind: "room", content: { code: HI, text: null }, device: null, tx: null,
        recipients: [{ userId: dad.id, read: false }, { userId: friend.id, read: false }],
      }, 1_000),
    );
    expect(await api("dad@example.com", "POST", `/api/messages/${id}/unmask`)).toEqual({
      status: 200,
      body: { firstUnmaskedAt: expect.any(Number) },
    });
    const friendState = await inStation((sql) =>
      sql.exec<{ first_unmasked_at: number | null }>(
        "SELECT first_unmasked_at FROM message_recipients WHERE message_id = ? AND user_id = ?",
        id,
        friend.id,
      ).one().first_unmasked_at,
    );
    expect(friendState).toBeNull();
  });

  it("keeps the first unmask time on later unmasks", async () => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    const replies = await inStation((sql) => {
      const caller = requireRow(sql, dad.id);
      return [unmask(sql, caller, sent.id, 5_000), unmask(sql, caller, sent.id, 9_000)];
    });
    expect(replies).toEqual([
      { status: 200, body: { firstUnmaskedAt: 5_000 } },
      { status: 200, body: { firstUnmaskedAt: 5_000 } },
    ]);
  });

  it.each([
    { name: "its sender", email: "you@example.com", offset: 0 },
    { name: "a member it was not sent to", email: "friend@example.com", offset: 0 },
    { name: "its recipient, for an id that does not exist", email: "dad@example.com", offset: 1_000 },
  ])("answers not_found when $name unmasks", async ({ email, offset }) => {
    const sent = messageOf(await sendTo("you@example.com", dad.id));
    expect(await api(email, "POST", `/api/messages/${sent.id + offset}/unmask`)).toEqual({
      status: 404,
      body: { error: "not_found" },
    });
  });
});
