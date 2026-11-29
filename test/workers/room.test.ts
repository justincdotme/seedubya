import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CLOSE_RATE,
  CLOSE_REMOVED,
  type MessageListResponse,
  type RoomEntry,
  type SummaryListResponse,
  type UserDto,
  type UsersResponse,
} from "../../src/shared/protocol";
import { admits, countFrame, type Attachment } from "../../src/station/room";
import { TestSocket, addMember, api, closeAll, inStation, join, resetStation, signIn, stationStub, upgrade } from "./helpers";

const HI = ".... .. / ...-.-";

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

  it("refuses a fourth socket for one member with 503 room_full", async () => {
    for (const device of ["One", "Two", "Three"]) await join("you@example.com", device);
    const fourth = await upgrade("you@example.com", "Four");
    expect(fourth.status).toBe(503);
    expect(fourth.webSocket).toBeNull();
    expect(await fourth.json()).toEqual({ error: "room_full" });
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

  it.each([
    { name: "the first frame ever", previous: undefined, now: 5, exceeded: false, count: 1 },
    { name: "the 100th frame in a second", previous: { start: 0, count: 99 }, now: 999, exceeded: false, count: 100 },
    { name: "the 101st frame in a second", previous: { start: 0, count: 100 }, now: 999, exceeded: true, count: 101 },
    { name: "the first frame once the second has passed", previous: { start: 0, count: 100 }, now: 1000, exceeded: false, count: 1 },
  ])("counts $name", ({ previous, now, exceeded, count }) => {
    const counted = countFrame(previous, now);
    expect(counted.exceeded).toBe(exceeded);
    expect(counted.window.count).toBe(count);
  });

  it("closes a socket that sends more than 100 frames in a second with 4429", async () => {
    const a = await join("you@example.com");
    await a.frame("hello");
    for (let n = 0; n < 101; n += 1) a.ws.send("x");
    expect(await a.closed()).toBe(CLOSE_RATE);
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
