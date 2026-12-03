import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOSE_FULL,
  CLOSE_RATE,
  CLOSE_REMOVED,
  type MessageListResponse,
  type RoomEntry,
  type SummaryListResponse,
  type UserDto,
  type UsersResponse,
} from "../../src/shared/protocol";
import {
  FRAME_BURST, SAVE_INTERVAL_MS, admits, admitsSave, countFrame, type Attachment, type FrameBucket,
} from "../../src/station/room";
import { TestSocket, addMember, api, closeAll, inStation, join, resetStation, signIn, stationStub, upgrade } from "./helpers";

const HI = ".... .. / ...-.-";
const GM = "--. -- / ...-.-";

let you: UserDto;
let dad: UserDto;
let friend: UserDto;

beforeEach(async () => {
  await resetStation();
  you = await signIn("you@example.com");
  dad = await signIn("dad@example.com");
  friend = await addMember("friend@example.com");
});

afterEach(closeAll);

function sortRoom(room: RoomEntry[]): RoomEntry[] {
  return [...room].sort((a, b) => a.c.localeCompare(b.c));
}

async function pair(): Promise<{ a: TestSocket; b: TestSocket; selfA: string; selfB: string }> {
  const a = await join("you@example.com", "Phone");
  const selfA = (await a.frame("hello")).self;
  const b = await join("dad@example.com", "Shack");
  const selfB = (await b.frame("hello")).self;
  await a.frame("room", (frame) => frame.room.length === 2);
  return { a, b, selfA, selfB };
}

async function inboxOf(email: string): Promise<SummaryListResponse["messages"]> {
  return ((await api(email, "GET", "/api/messages?box=inbox")).body as SummaryListResponse).messages;
}

async function listOf(email: string, box: "sent" | "room"): Promise<MessageListResponse["messages"]> {
  return ((await api(email, "GET", `/api/messages?box=${box}`)).body as MessageListResponse).messages;
}

describe("joining", () => {
  it.each([
    { name: "an authenticated stranger", email: "stranger@example.com", removeFriend: false },
    { name: "a removed member", email: "friend@example.com", removeFriend: true },
  ])("refuses $name with 403 before accepting a socket", async ({ email, removeFriend }) => {
    if (removeFriend) await api("you@example.com", "POST", `/api/users/${friend.id}/remove`);
    const response = await upgrade(email);
    expect(response.status).toBe(403);
    expect(response.webSocket).toBeNull();
    expect(await response.json()).toEqual({ error: "not_member" });
  });

  it("greets a joining socket with its own connection id and the room", async () => {
    const a = await join("you@example.com", "Phone");
    const hello = await a.frame("hello");
    expect(hello).toEqual({
      t: "hello",
      you: you.id,
      self: expect.stringMatching(/^[a-z0-9]+$/),
      room: [{ c: hello.self, u: you.id, d: "Phone" }],
    });
  });

  it("answers an upgrade through the Worker with a 101 that carries no security headers", async () => {
    const response = await upgrade("you@example.com");
    expect(response.status).toBe(101);
    if (response.webSocket === null) throw new Error("the upgrade returned no socket");
    const socket = new TestSocket(response.webSocket);
    await socket.frame("hello");
    await socket.close();
    const names = ["Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy"];
    expect(names.map((name) => response.headers.get(name))).toEqual([null, null, null]);
  });

  it("sends the room to everyone when a member joins and again when they leave", async () => {
    const a = await join("you@example.com", "Phone");
    const helloA = await a.frame("hello");
    const b = await join("dad@example.com", "Shack");
    const helloB = await b.frame("hello");
    const both = sortRoom([
      { c: helloA.self, u: you.id, d: "Phone" },
      { c: helloB.self, u: dad.id, d: "Shack" },
    ]);
    expect(helloB.self).not.toBe(helloA.self);
    expect(sortRoom(helloB.room)).toEqual(both);
    expect(sortRoom((await a.frame("room", (frame) => frame.room.length === 2)).room)).toEqual(both);
    await b.close();
    expect((await a.frame("room", (frame) => frame.room.length === 1)).room).toEqual([
      { c: helloA.self, u: you.id, d: "Phone" },
    ]);
  });

  it.each([
    { name: "with a code", close: (ws: WebSocket) => ws.close(1000, "done"), code: 1000 },
    { name: "without a code", close: (ws: WebSocket) => ws.close(), code: 1005 },
  ])("answers a close the client starts $name and drops it from the room", async ({ close, code }) => {
    const { a, b, selfA } = await pair();
    close(b.ws);
    expect(await b.closed()).toBe(code);
    expect((await a.frame("room", (frame) => frame.room.length === 1)).room.map((entry) => entry.c)).toEqual([selfA]);
  });

  it.each([
    { name: "an invalid nickname", device: "Bad!" },
    { name: "no nickname", device: undefined },
  ])("lists a socket with $name with an empty device", async ({ device }) => {
    const a = await join("you@example.com", device);
    expect((await a.frame("hello")).room.map((entry) => entry.d)).toEqual([""]);
  });

  it("lists one member on two devices as two entries and counts both in inRoom", async () => {
    const a = await join("you@example.com", "Phone");
    const helloA = await a.frame("hello");
    const b = await join("you@example.com", "Laptop");
    const helloB = await b.frame("hello");
    expect(sortRoom(helloB.room)).toEqual(sortRoom([
      { c: helloA.self, u: you.id, d: "Phone" },
      { c: helloB.self, u: you.id, d: "Laptop" },
    ]));
    const listed = (await api("dad@example.com", "GET", "/api/users")).body as UsersResponse;
    expect(listed.users.map((user) => [user.username, user.inRoom])).toEqual([
      ["you@example.com", 2],
      ["dad@example.com", 0],
      ["friend@example.com", 0],
    ]);
  });

  it.each([
    { name: "a fourth socket of one member", seats: [["you@example.com", 3]], extra: "you@example.com" },
    {
      name: "a 17th socket",
      seats: [
        ["you@example.com", 3], ["dad@example.com", 3], ["friend@example.com", 3],
        ["aunt@example.com", 3], ["cousin@example.com", 3], ["uncle@example.com", 1],
      ],
      extra: "uncle@example.com",
    },
  ] as const)("closes $name with 4503 without the room ever counting it", async ({ seats, extra }) => {
    const seated: TestSocket[] = [];
    for (const [email, count] of seats) {
      if (![you, dad, friend].some((member) => member.username === email)) await addMember(email);
      for (let n = 0; n < count; n += 1) {
        const socket = await join(email);
        await socket.frame("hello");
        seated.push(socket);
      }
    }
    const first = seated[0]!;
    await first.frame("room", (frame) => frame.room.length === seated.length);
    const refused = await join(extra);
    expect(await refused.closed()).toBe(CLOSE_FULL);
    expect(await refused.none(["hello"])).toBe(true);
    expect(await first.none(["room"])).toBe(true);
    const listed = await runInDurableObject(stationStub(), (_instance, state) => state.getWebSockets().length);
    expect(listed).toBe(seated.length);
  });
});

describe("guards", () => {
  function sockets(count: number, userId: (n: number) => number): Attachment[] {
    return Array.from({ length: count }, (_, n) => ({ userId: userId(n), device: "", conn: `c${n}` }));
  }

  it.each([
    { name: "15 sockets of other members", room: sockets(15, (n) => 100 + n), admitted: true },
    { name: "16 sockets of other members", room: sockets(16, (n) => 100 + n), admitted: false },
    { name: "2 sockets of the same member", room: sockets(2, () => 1), admitted: true },
    { name: "3 sockets of the same member", room: sockets(3, () => 1), admitted: false },
  ])("admits member 1 into a room holding $name: $admitted", ({ room, admitted }) => {
    expect(admits(room, 1)).toBe(admitted);
  });

  function admittedAtOnce(previous: FrameBucket | undefined, now: number): number {
    let bucket = previous;
    for (let admitted = 0; ; admitted += 1) {
      const counted = countFrame(bucket, now);
      if (counted.exceeded) return admitted;
      bucket = counted.bucket;
    }
  }

  it.each([
    { name: "a member with no frames yet", previous: undefined, now: 0, admitted: FRAME_BURST },
    { name: "an empty bucket 33 ms later", previous: { at: 0, tokens: 0 }, now: 33, admitted: 0 },
    { name: "an empty bucket 34 ms later", previous: { at: 0, tokens: 0 }, now: 34, admitted: 1 },
    { name: "an empty bucket a second later", previous: { at: 0, tokens: 0 }, now: 1000, admitted: 30 },
    { name: "an empty bucket an hour later", previous: { at: 0, tokens: 0 }, now: 3_600_000, admitted: FRAME_BURST },
  ])("admits $admitted frames at once from $name", ({ previous, now, admitted }) => {
    expect(admittedAtOnce(previous, now)).toBe(admitted);
  });

  it.each([
    { name: "a first save", last: undefined, now: 1_000, admitted: true },
    { name: "a save 4999 ms after the last", last: 1_000, now: 5_999, admitted: false },
    { name: "a save 5000 ms after the last", last: 1_000, now: 6_000, admitted: true },
  ])("admits $name: $admitted", ({ last, now, admitted }) => {
    expect(admitsSave(last, now)).toBe(admitted);
  });

  it("counts frames per member across sockets and closes the socket that overruns the burst", async () => {
    const a = await join("you@example.com", "Phone");
    const selfA = (await a.frame("hello")).self;
    const b = await join("you@example.com", "Laptop");
    await b.frame("hello");
    await a.frame("room", (frame) => frame.room.length === 2);
    // Each socket alone stays under the burst; only their sum overruns it.
    const each = FRAME_BURST / 2 + 50;
    for (let n = 0; n < each; n += 1) a.ws.send("x");
    a.sendJson({ t: "sym", tx: "abcdefgh", s: "." });
    await b.frame("sym");
    for (let n = 0; n < each; n += 1) b.ws.send("x");
    expect(await b.closed()).toBe(CLOSE_RATE);
    expect((await a.frame("room", (frame) => frame.room.length === 1)).room).toEqual([{ c: selfA, u: you.id, d: "Phone" }]);
  });

  it("marks the attachment of a socket the Station closes", async () => {
    const f = await join("friend@example.com");
    await f.frame("hello");
    const marked = await runInDurableObject(stationStub(), async (instance, state) => {
      await instance.removeUser("you@example.com", friend.id);
      return state.getWebSockets().map((ws) => ws.deserializeAttachment() as Attachment);
    });
    expect(marked).toEqual([expect.objectContaining({ userId: friend.id, closed: true })]);
    expect(await f.closed()).toBe(CLOSE_REMOVED);
  });

  it("drops frames from a socket whose attachment carries the closed marker", async () => {
    const a = await join("you@example.com");
    await a.frame("hello");
    // A fresh attachment and no in-memory state is what the Station sees after hibernation.
    await runInDurableObject(stationStub(), (_instance, state) => {
      for (const ws of state.getWebSockets()) ws.serializeAttachment({ ...(ws.deserializeAttachment() as Attachment), closed: true });
    });
    a.sendJson({ t: "msg", tx: "k3f9a1b2", code: HI, text: null });
    expect(await a.none(["msg", "err"])).toBe(true);
    expect(await listOf("you@example.com", "sent")).toEqual([]);
  });

  it("answers ping with pong", async () => {
    const a = await join("you@example.com");
    await a.frame("hello");
    a.ws.send("ping");
    expect(await a.text("pong")).toBe("pong");
  });

  it("closes a removed member's sockets with 4403 and updates the room", async () => {
    const a = await join("you@example.com", "Phone");
    const helloA = await a.frame("hello");
    const f = await join("friend@example.com");
    await f.frame("hello");
    await a.frame("room", (frame) => frame.room.length === 2);
    expect((await api("you@example.com", "POST", `/api/users/${friend.id}/remove`)).status).toBe(200);
    expect(await f.closed()).toBe(CLOSE_REMOVED);
    expect((await a.frame("room", (frame) => frame.room.length === 1)).room).toEqual([
      { c: helloA.self, u: you.id, d: "Phone" },
    ]);
  });
});

describe("relay", () => {
  it("relays a sym frame to the other sockets with the sender's identity, and not back to the sender", async () => {
    const { a, b, selfA } = await pair();
    a.sendJson({ t: "sym", tx: "abcdefgh", s: ".- ", c: "forged", from: 999, d: "Fake" });
    expect(await b.frame("sym")).toEqual({ t: "sym", c: selfA, from: you.id, d: "Phone", tx: "abcdefgh", s: ".- " });
    expect(await a.none(["sym"])).toBe(true);
  });

  it.each([
    { name: "text that is not JSON", raw: "not json" },
    { name: "a frame without a tx", raw: JSON.stringify({ t: "sym", s: "." }) },
    { name: "an invalid tx", raw: JSON.stringify({ t: "sym", tx: "ABC", s: "." }) },
    { name: "symbols outside the alphabet", raw: JSON.stringify({ t: "sym", tx: "abcdefgh", s: ".x" }) },
    { name: "more than 64 symbols", raw: JSON.stringify({ t: "sym", tx: "abcdefgh", s: ".".repeat(65) }) },
    { name: "a sym frame over 256 bytes", raw: JSON.stringify({ t: "sym", tx: "abcdefgh", s: ".", pad: "x".repeat(256) }) },
    { name: "a msg frame over 8 KB", raw: JSON.stringify({ t: "msg", tx: "abcdefgh", code: `${". ".repeat(4100)}...-.-`, text: null }) },
    { name: "a msg frame with an invalid tx", raw: JSON.stringify({ t: "msg", tx: "ABC", code: HI, text: null }) },
    { name: "an unknown frame type", raw: JSON.stringify({ t: "hello", tx: "abcdefgh" }) },
  ])("drops $name and keeps the socket open", async ({ raw }) => {
    const { a, b } = await pair();
    a.ws.send(raw);
    const [quietAtB, quietAtA] = await Promise.all([b.none(["sym", "msg", "err"]), a.none(["msg", "err"])]);
    expect([quietAtB, quietAtA]).toEqual([true, true]);
    a.sendJson({ t: "sym", tx: "abcdefgh", s: "." });
    expect((await b.frame("sym")).s).toBe(".");
    expect(await listOf("you@example.com", "room")).toEqual([]);
  });

  it("drops a binary frame", async () => {
    const { a, b } = await pair();
    a.ws.send(new Uint8Array([1, 2, 3]));
    expect(await b.none(["sym", "msg", "err"])).toBe(true);
  });
});

describe("activity", () => {
  it.each([
    { name: "a valid frame", raw: JSON.stringify({ t: "sym", tx: "abcdefgh", s: "." }), touched: true },
    { name: "a malformed frame", raw: "not json", touched: false },
    { name: "a msg without <SK>", raw: JSON.stringify({ t: "msg", tx: "abcdefgh", code: ".... ..", text: null }), touched: false },
  ])("records activity from $name: $touched", async ({ raw, touched }) => {
    const a = await join("you@example.com");
    await a.frame("hello");
    await inStation((sql) => sql.exec("UPDATE users SET last_active_at = 0 WHERE id = ?", you.id));
    a.ws.send(raw);
    // The Station handles a socket's frames in order, so the close is only handled after the frame.
    await a.close();
    const stored = await inStation(
      (sql) => sql.exec<{ last_active_at: number }>("SELECT last_active_at FROM users WHERE id = ?", you.id).one().last_active_at,
    );
    expect(stored > 0).toBe(touched);
  });
});

describe("room messages", () => {
  it("stores a msg, relays it with its id to every socket, and sets read state by presence", async () => {
    const { a, b, selfA } = await pair();
    a.sendJson({ t: "msg", tx: "k3f9a1b2", code: HI, text: "HI <SK>" });
    const [atSender, atDad] = await Promise.all([a.frame("msg"), b.frame("msg")]);
    expect(atSender).toEqual({
      t: "msg", c: selfA, from: you.id, d: "Phone", tx: "k3f9a1b2",
      id: expect.any(Number), code: HI, text: "HI <SK>", at: expect.any(Number),
    });
    expect(atDad).toEqual(atSender);
    expect((await inboxOf("dad@example.com")).map((m) => [m.id, m.kind, m.read, m.device])).toEqual([[atSender.id, "room", true, "Phone"]]);
    expect((await inboxOf("friend@example.com")).map((m) => [m.id, m.kind, m.read, m.device])).toEqual([[atSender.id, "room", false, "Phone"]]);
    expect(await inboxOf("you@example.com")).toEqual([]);
    expect(await listOf("you@example.com", "sent")).toEqual([{
      id: atSender.id,
      kind: "room",
      from: { id: you.id, username: "you@example.com", callsign: null },
      device: "Phone",
      to: null,
      createdAt: atSender.at,
      code: HI,
      text: "HI <SK>",
      myState: null,
      recipientState: null,
      recipients: [
        { id: dad.id, username: "dad@example.com", callsign: null },
        { id: friend.id, username: "friend@example.com", callsign: null },
      ],
    }]);
    for (const email of ["you@example.com", "dad@example.com", "friend@example.com"]) {
      expect((await listOf(email, "room")).map((m) => m.id)).toEqual([atSender.id]);
    }
  });

  it("stores a keyed msg from a socket without a nickname with null text and null device", async () => {
    const a = await join("you@example.com");
    await a.frame("hello");
    a.sendJson({ t: "msg", tx: "k3f9a1b2", code: HI, text: null });
    expect(await a.frame("msg")).toMatchObject({ d: "", text: null });
    expect((await listOf("you@example.com", "sent")).map((m) => [m.text, m.device])).toEqual([[null, null]]);
  });

  it.each([
    { name: "the same transmission", code: HI, text: "HI <SK>" },
    { name: "the same tx with other content", code: GM, text: null },
  ])("answers a resend of $name on a new socket with the saved message, to the sender only", async ({ code, text }) => {
    const { a, b } = await pair();
    a.sendJson({ t: "msg", tx: "k3f9a1b2c4d5", code: HI, text: "HI <SK>" });
    const [saved] = await Promise.all([a.frame("msg"), b.frame("msg")]);
    await a.close();
    await b.frame("room", (frame) => frame.room.length === 1);
    const again = await join("you@example.com", "Laptop");
    const self = (await again.frame("hello")).self;
    again.sendJson({ t: "msg", tx: "k3f9a1b2c4d5", code, text });
    expect(await again.frame("msg")).toEqual({ ...saved, c: self });
    expect(await b.none(["msg"])).toBe(true);
    expect((await listOf("you@example.com", "sent")).map((m) => m.id)).toEqual([saved.id]);
  });

  it("saves the same tx from another member as a message of its own", async () => {
    const { a, b } = await pair();
    a.sendJson({ t: "msg", tx: "k3f9a1b2c4d5", code: HI, text: null });
    const [mine] = await Promise.all([a.frame("msg"), b.frame("msg")]);
    b.sendJson({ t: "msg", tx: "k3f9a1b2c4d5", code: GM, text: null });
    const theirs = await b.frame("msg");
    expect(theirs).toMatchObject({ from: dad.id, code: GM });
    expect(theirs.id).not.toBe(mine.id);
    expect((await listOf("dad@example.com", "sent")).map((m) => m.id)).toEqual([theirs.id]);
  });

  it("refuses a second save within five seconds with rate_limited and stores it once they pass", async () => {
    const { a, b } = await pair();
    a.sendJson({ t: "msg", tx: "first0000001", code: HI, text: null });
    const [first] = await Promise.all([a.frame("msg"), b.frame("msg")]);
    a.sendJson({ t: "msg", tx: "second000001", code: GM, text: null });
    expect(await a.frame("err")).toEqual({ t: "err", tx: "second000001", error: "rate_limited" });
    expect(await b.none(["msg"])).toBe(true);
    expect((await listOf("you@example.com", "sent")).map((m) => m.id)).toEqual([first.id]);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(first.at + SAVE_INTERVAL_MS);
      a.sendJson({ t: "msg", tx: "second000001", code: GM, text: null });
      expect(await b.frame("msg")).toMatchObject({ tx: "second000001", code: GM, at: first.at + SAVE_INTERVAL_MS });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { name: "one socket", senders: [0, 0, 0] },
    { name: "two sockets of the member", senders: [0, 1, 0] },
  ])("closes the socket that draws a third refusal in a row from $name with 4429 and stores none of them", async ({ senders }) => {
    const phone = await join("you@example.com", "Phone");
    await phone.frame("hello");
    const laptop = await join("you@example.com", "Laptop");
    const selfLaptop = (await laptop.frame("hello")).self;
    await phone.frame("room", (frame) => frame.room.length === 2);
    const sockets = [phone, laptop];
    phone.sendJson({ t: "msg", tx: "first0000001", code: HI, text: null });
    const first = await phone.frame("msg");
    const refused: string[] = [];
    for (const [n, index] of senders.entries()) {
      const tx = `refused00000${n}`;
      sockets[index]!.sendJson({ t: "msg", tx, code: GM, text: null });
      refused.push((await sockets[index]!.frame("err")).tx);
    }
    expect(refused).toEqual(["refused000000", "refused000001", "refused000002"]);
    expect(await phone.closed()).toBe(CLOSE_RATE);
    expect((await laptop.frame("room", (frame) => frame.room.length === 1)).room).toEqual([{ c: selfLaptop, u: you.id, d: "Laptop" }]);
    expect((await listOf("you@example.com", "sent")).map((m) => m.id)).toEqual([first.id]);
  });

  it("starts the refusal count afresh after a save", async () => {
    const { a, b } = await pair();
    a.sendJson({ t: "msg", tx: "first0000001", code: HI, text: null });
    const first = await a.frame("msg");
    a.sendJson({ t: "msg", tx: "refused00001", code: GM, text: null });
    await a.frame("err");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(first.at + SAVE_INTERVAL_MS);
      a.sendJson({ t: "msg", tx: "second000001", code: GM, text: null });
      await a.frame("msg", (frame) => frame.tx === "second000001");
      for (const tx of ["refused00002", "refused00003"]) {
        a.sendJson({ t: "msg", tx, code: HI, text: null });
        expect(await a.frame("err")).toMatchObject({ tx, error: "rate_limited" });
      }
      a.sendJson({ t: "sym", tx: "abcdefgh", s: "." });
      expect((await b.frame("sym")).s).toBe(".");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stores a msg the client sent just before closing its socket", async () => {
    const a = await join("you@example.com", "Phone");
    await a.frame("hello");
    a.sendJson({ t: "msg", tx: "k3f9a1b2", code: HI, text: null });
    await a.close();
    expect((await listOf("you@example.com", "sent")).map((m) => m.code)).toEqual([HI]);
  });

  it.each([
    { name: "a code that does not end with <SK>", code: ".... ..", text: null, field: "code" },
    { name: "a code that is only <SK>", code: "...-.-", text: null, field: "code" },
    { name: "text that does not match its code", code: HI, text: "HO <SK>", field: "text" },
  ])("refuses $name with an err to the sender only and stores nothing", async ({ code, text, field }) => {
    const { a, b } = await pair();
    a.sendJson({ t: "msg", tx: "k3f9a1b2", code, text });
    expect(await a.frame("err")).toEqual({ t: "err", tx: "k3f9a1b2", error: "invalid", field });
    expect(await b.none(["msg", "err"])).toBe(true);
    expect(await listOf("you@example.com", "room")).toEqual([]);
  });
});
