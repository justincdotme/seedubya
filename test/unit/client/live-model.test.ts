import { describe, expect, it } from "vitest";
import type { RoomEntry, UserDto } from "../../../src/shared/protocol";
import { createExpiry } from "../../../src/client/expiry";
import {
  awayMembers, cardStatus, codeToSymbols, connLabel, createRevealQueue, createUnmaskLedger, departedSenders, liveMsgTarget, msgRoute, needsUserReload,
  openUnlessExpired, ROOM_HISTORY_START, roomRows, savedTransmission, stalePlayers, takeRoomPage, unmaskTargets, unseenScrollback, wantsOlderRoom,
  type RoomHistory,
} from "../../../src/client/views/live-model";

const user = (id: number, status: UserDto["status"] = "active"): UserDto => ({
  id, username: `u${id}@example.com`, callsign: null, status, isAdmin: false, lastActiveAt: null, online: false, inRoom: 0,
});

describe("codeToSymbols", () => {
  it.each([
    { name: "glyph and word breaks in stream order", code: ".- / ...-.-", want: ".- /...-.- " },
    { name: "two glyphs in one word", code: ".- -...", want: ".- -... " },
    { name: "an invalid code feeds nothing", code: "x", want: "" },
  ])("$name", ({ code, want }) => {
    expect(codeToSymbols(code)).toBe(want);
  });
});

describe("reveal queue", () => {
  it("routes revealed symbols back to the transmission that queued them, in order", () => {
    const q = createRevealQueue();
    q.push("q1|aaaaaaaa", ".- ");
    q.push("q1|bbbbbbbb", "-");
    expect(q.take(".-")).toEqual([{ key: "q1|aaaaaaaa", symbols: ".-" }]);
    expect(q.take(" -")).toEqual([{ key: "q1|aaaaaaaa", symbols: " " }, { key: "q1|bbbbbbbb", symbols: "-" }]);
    expect(q.has("q1|aaaaaaaa")).toBe(false);
    expect(q.has("q1|bbbbbbbb")).toBe(false);
  });

  it("reports a transmission as queued until its last symbol is revealed", () => {
    const q = createRevealQueue();
    q.push("k", "..");
    q.take(".");
    expect(q.has("k")).toBe(true);
  });
});

describe("cardStatus", () => {
  const base = { mine: false, heard: true, complete: false, queued: true, saved: false };
  it.each([
    { name: "arriving: SENDING, not saved, not playable", flags: base, want: { sending: true, notSaved: true, playable: false } },
    { name: "msg arrived but backlog still playing stays SENDING", flags: { ...base, complete: true, saved: true }, want: { sending: true, playable: false } },
    { name: "msg arrived and backlog heard: idle and playable", flags: { ...base, complete: true, saved: true, queued: false }, want: { sending: false, playable: true, open: false } },
    { name: "sender left without <SK>: not sending, open, NOT SAVED", flags: { ...base, complete: true, queued: false }, want: { sending: false, notSaved: true, open: true } },
    { name: "the member's own card never shows SENDING", flags: { ...base, mine: true }, want: { sending: false, open: true } },
    { name: "silence between symbols is not the end of a transmission", flags: { ...base, queued: false }, want: { sending: true } },
  ])("$name", ({ flags, want }) => {
    expect(cardStatus(flags)).toMatchObject(want);
  });
});

describe("room list", () => {
  const room: RoomEntry[] = [{ c: "q1", u: 7, d: "Laptop" }, { c: "q2", u: 7, d: "Laptop" }, { c: "m2", u: 9, d: "Shack" }];

  it("marks only the receiving connection, even beside a twin with the same nickname", () => {
    expect(roomRows(room, "q2", new Set(["m2"])).map((r) => [r.conn, r.self, r.sending])).toEqual([
      ["q1", false, false], ["q2", true, false], ["m2", false, true],
    ]);
  });

  it.each([
    { name: "members in the room are not listed as away", users: [user(7), user(9), user(11)], want: [11] },
    { name: "invited and removed members are not listed", users: [user(11, "invited"), user(12, "removed")], want: [] },
  ])("$name", ({ users, want }) => {
    expect(awayMembers(users, room).map((u) => u.id)).toEqual(want);
  });

  it.each([
    { name: "every entry is a known user", users: [user(7), user(9)], want: false },
    { name: "an entry names a user the client does not know", users: [user(7)], want: true },
  ])("reload users: $name", ({ users, want }) => {
    expect(needsUserReload(room, users)).toBe(want);
  });
});

describe("connLabel", () => {
  it.each([
    { name: "connected", status: { state: "connected" }, left: null, want: { lamp: "green", text: "CONNECTED", reconnect: false } },
    { name: "connecting blinks", status: { state: "connecting" }, left: null, want: { lamp: "amber", blink: true, text: "CONNECTING" } },
    { name: "countdown rounds up", status: { state: "reconnecting", retryInMs: 2500 }, left: 2100, want: { text: "RECONNECTING IN 3 S" } },
    { name: "reconnecting with no wait left", status: { state: "reconnecting" }, left: null, want: { text: "RECONNECTING" } },
    { name: "removed", status: { state: "stopped", reason: "removed" }, left: null, want: { lamp: "red", text: "STOPPED: REMOVED FROM THE GROUP", reconnect: false } },
    { name: "rate limit has no reconnect control", status: { state: "stopped", reason: "rate" }, left: null, want: { text: "STOPPED: SENDING TOO FAST", reconnect: false } },
    { name: "session expired", status: { state: "stopped", reason: "expired" }, left: null, want: { text: "STOPPED: SESSION EXPIRED", reconnect: false } },
    { name: "not a member", status: { state: "stopped", reason: "not_member" }, left: null, want: { text: "STOPPED: NOT A MEMBER", reconnect: false } },
    { name: "only a failed reconnect offers the control", status: { state: "stopped", reason: "failed" }, left: null, want: { text: "STOPPED: COULD NOT RECONNECT", reconnect: true } },
  ] as const)("$name", ({ status, left, want }) => {
    expect(connLabel(status, left)).toMatchObject(want);
  });
});

describe("unmaskTargets", () => {
  it("asks once for each saved message revealed to its recipient", () => {
    const cards = [
      { messageId: 405, recipient: true, unmasked: false },
      { messageId: 404, recipient: true, unmasked: true },
      { messageId: 399, recipient: false, unmasked: false },
      { messageId: null, recipient: true, unmasked: false },
      { messageId: 501, recipient: true, unmasked: false },
    ];
    expect(unmaskTargets(cards, new Set([501]))).toEqual([405]);
  });
});

describe("unmask ledger", () => {
  const card = (messageId: number) => ({ messageId, recipient: true, unmasked: false });

  it.each([
    { name: "TEXT off asks for nothing", steps: [{ shown: false, cards: [405] }], want: [[]] },
    { name: "each revealed message is asked for once", steps: [{ shown: true, cards: [405] }, { shown: true, cards: [405, 406] }], want: [[405], [406]] },
    {
      name: "a failed call is not retried while TEXT stays on",
      steps: [{ shown: true, cards: [405], fail: [405] }, { shown: true, cards: [405, 406] }], want: [[405], [406]],
    },
    {
      name: "a failed call is retried when the member reveals TEXT again",
      steps: [{ shown: true, cards: [405], fail: [405] }, { shown: false, cards: [405] }, { shown: true, cards: [405] }], want: [[405], [], [405]],
    },
    {
      name: "revealing again does not repeat a call that succeeded",
      steps: [{ shown: true, cards: [405] }, { shown: false, cards: [405] }, { shown: true, cards: [405] }], want: [[405], [], []],
    },
  ])("$name", ({ steps, want }) => {
    const ledger = createUnmaskLedger();
    const got = steps.map((step: { shown: boolean; cards: number[]; fail?: number[] }) => {
      const ids = ledger.take(step.cards.map(card), step.shown);
      for (const id of step.fail ?? []) ledger.failed(id);
      return ids;
    });
    expect(got).toEqual(want);
  });
});

describe("msgRoute", () => {
  it.each([
    { name: "the echo of the open transmission on this socket", frame: { c: "q7", tx: "k3f9a1b2" }, self: "q7", myTx: "k3f9a1b2", want: "own" },
    { name: "an echo on this socket of another transmission", frame: { c: "q7", tx: "zzzz0000" }, self: "q7", myTx: "k3f9a1b2", want: "mine" },
    { name: "an echo on this socket with nothing open", frame: { c: "q7", tx: "k3f9a1b2" }, self: "q7", myTx: null, want: "mine" },
    { name: "another connection carrying this device's open tx", frame: { c: "m2", tx: "k3f9a1b2" }, self: "q7", myTx: "k3f9a1b2", want: "remote" },
    { name: "another connection's transmission", frame: { c: "m2", tx: "aaaa1111" }, self: "q7", myTx: "k3f9a1b2", want: "remote" },
    { name: "before hello names this socket", frame: { c: "m2", tx: "k3f9a1b2" }, self: null, myTx: "k3f9a1b2", want: "remote" },
  ] as const)("$name", ({ frame, self, myTx, want }) => {
    expect(msgRoute(frame, self, myTx)).toBe(want);
  });
});

describe("liveMsgTarget", () => {
  it.each([
    { name: "a card already playing the transmission takes the msg", hasCard: true, saved: [], want: "card" },
    { name: "a card playing the transmission takes the msg even when scrollback shows it too", hasCard: true, saved: [412], want: "card" },
    { name: "a msg nobody has seen gets a new card", hasCard: false, saved: [], want: "new" },
    { name: "a msg beside other saved cards gets a new card", hasCard: false, saved: [411, 410], want: "new" },
    { name: "a msg scrollback already shows is skipped", hasCard: false, saved: [412], want: "skip" },
  ] as const)("$name", ({ hasCard, saved, want }) => {
    expect(liveMsgTarget(hasCard, 412, new Set(saved))).toBe(want);
  });
});

describe("unseenScrollback", () => {
  const messages = [{ id: 412 }, { id: 411 }, { id: 410 }];
  it.each([
    { name: "nothing on screen keeps every message in order", saved: [], want: [412, 411, 410] },
    { name: "a message already on a live card is skipped", saved: [411], want: [412, 410] },
    { name: "a retry skips what an earlier load already showed", saved: [412, 411, 410], want: [] },
  ])("$name", ({ saved, want }) => {
    expect(unseenScrollback(messages, new Set(saved)).map((m) => m.id)).toEqual(want);
  });
});

describe("savedTransmission", () => {
  const ME = 7;
  const SENT = { code: ".- / ...-.-", text: "A <SK>", sentAt: 1_000 };
  const row = (id: number, over: Partial<{ from: number; code: string; text: string | null; createdAt: number }> = {}) => ({
    id, from: { id: over.from ?? ME }, code: over.code ?? SENT.code, text: over.text === undefined ? SENT.text : over.text, createdAt: over.createdAt ?? 1_050,
  });
  it.each([
    { name: "the saved copy of the transmission", messages: [row(412)], saved: [], want: 412 },
    { name: "saved in the same millisecond as the send", messages: [row(412, { createdAt: 1_000 })], saved: [], want: 412 },
    { name: "the same content from another member", messages: [row(412, { from: 9 })], saved: [], want: null },
    { name: "different code", messages: [row(412, { code: ".- .- / ...-.-" })], saved: [], want: null },
    { name: "keyed rather than typed, so no text", messages: [row(412, { text: null })], saved: [], want: null },
    { name: "an identical message saved before the send", messages: [row(411, { createdAt: 999 })], saved: [], want: null },
    { name: "an identical message already on a card", messages: [row(412)], saved: [412], want: null },
    { name: "the oldest match after the send, when the member repeated it from another device", messages: [row(414, { createdAt: 1_400 }), row(413), row(411, { createdAt: 900 })], saved: [], want: 413 },
    { name: "an empty page", messages: [], saved: [], want: null },
  ])("$name", ({ messages, saved, want }) => {
    expect(savedTransmission(messages, SENT, ME, new Set(saved))?.id ?? null).toBe(want);
  });
});

describe("wantsOlderRoom", () => {
  const ready: RoomHistory = { before: 300, more: true, loaded: 50, loading: false, failed: false };
  it.each([
    { name: "near the top with more to load", history: ready, scrollTop: 40, want: true },
    { name: "at the very top", history: ready, scrollTop: 0, want: true },
    { name: "far from the top", history: ready, scrollTop: 900, want: false },
    { name: "a load already in flight", history: { ...ready, loading: true }, scrollTop: 0, want: false },
    { name: "the server has nothing older", history: { ...ready, more: false }, scrollTop: 0, want: false },
    { name: "the cap is reached", history: { ...ready, loaded: 200 }, scrollTop: 0, want: false },
    { name: "one short of the cap", history: { ...ready, loaded: 199 }, scrollTop: 0, want: true },
    { name: "a failed load waits for RETRY", history: { ...ready, failed: true }, scrollTop: 0, want: false },
    { name: "the first page has not arrived", history: ROOM_HISTORY_START, scrollTop: 0, want: false },
  ])("$name", ({ history, scrollTop, want }) => {
    expect(wantsOlderRoom(history, scrollTop, 200)).toBe(want);
  });
});

describe("takeRoomPage", () => {
  const page = (from: number, n: number, more: boolean) => ({ messages: Array.from({ length: n }, (_, i) => ({ id: from - i })), more });
  it.each([
    {
      name: "the first page sets the next before to its oldest id",
      history: { ...ROOM_HISTORY_START, loading: true }, page: page(400, 50, true), cap: 200,
      want: { kept: [400, 351], history: { before: 351, more: true, loaded: 50, loading: false, failed: false } },
    },
    {
      name: "an older page moves before down and counts toward the cap",
      history: { before: 351, more: true, loaded: 50, loading: true, failed: false }, page: page(350, 50, true), cap: 200,
      want: { kept: [350, 301], history: { before: 301, more: true, loaded: 100, loading: false, failed: false } },
    },
    {
      name: "a page past the cap keeps only the newest rows up to it",
      history: { before: 251, more: true, loaded: 150, loading: true, failed: false }, page: page(250, 50, true), cap: 180,
      want: { kept: [250, 221], history: { before: 221, more: true, loaded: 180, loading: false, failed: false } },
    },
    {
      name: "a cap below one page trims the first page",
      history: ROOM_HISTORY_START, page: page(400, 50, true), cap: 10,
      want: { kept: [400, 391], history: { before: 391, more: true, loaded: 10, loading: false, failed: false } },
    },
    {
      name: "the last page ends the history",
      history: { before: 301, more: true, loaded: 100, loading: true, failed: false }, page: page(300, 12, false), cap: 200,
      want: { kept: [300, 289], history: { before: 289, more: false, loaded: 112, loading: false, failed: false } },
    },
    {
      name: "an empty room keeps no before",
      history: ROOM_HISTORY_START, page: page(0, 0, false), cap: 200,
      want: { kept: [], history: { before: null, more: false, loaded: 0, loading: false, failed: false } },
    },
  ])("$name", ({ history, page, cap, want }) => {
    const taken = takeRoomPage(history, page, cap);
    const ids = taken.messages.map((m) => m.id);
    expect({ kept: ids.length ? [ids[0], ids[ids.length - 1]] : [], history: taken.history }).toEqual(want);
    expect(ids).toEqual(page.messages.slice(0, ids.length).map((m) => m.id));
  });
});

describe("departedSenders", () => {
  const room: RoomEntry[] = [{ c: "m2", u: 9, d: "Shack" }];
  const cards = [
    { key: "m2|aaaa1111", conn: "m2", mine: false, heard: true, complete: false },
    { key: "q3|bbbb2222", conn: "q3", mine: false, heard: true, complete: false },
    { key: "q3|cccc3333", conn: "q3", mine: false, heard: true, complete: true },
    { key: "q4|dddd4444", conn: "q4", mine: false, heard: false, complete: false },
    { key: "q7|eeee5555", conn: "q7", mine: true, heard: true, complete: false },
  ];
  it.each([
    { name: "only open remote transmissions whose sender left", room, want: ["q3|bbbb2222"] },
    { name: "with no room list every open remote transmission ends", room: [], want: ["m2|aaaa1111", "q3|bbbb2222"] },
  ])("$name", ({ room, want }) => {
    expect(departedSenders(cards, room)).toEqual(want);
  });
});

describe("stalePlayers", () => {
  const room: RoomEntry[] = [{ c: "m2", u: 9, d: "Shack" }];
  it.each([
    { name: "a player for a connection still in the room is kept", players: [{ conn: "m2", busy: false }], want: [] },
    { name: "an idle player whose connection left is disposed", players: [{ conn: "q3", busy: false }], want: ["q3"] },
    { name: "a player still sounding outlives its connection", players: [{ conn: "q3", busy: true }], want: [] },
  ])("$name", ({ players, want }) => {
    expect(stalePlayers(players, room)).toEqual(want);
  });
});

describe("openUnlessExpired", () => {
  it.each([
    { name: "a session that expired before mounting never connects", expireAt: "before", end: "expired", want: ["close", "stopped expired"] },
    { name: "expiry while in the room closes the socket", expireAt: "inside", end: "expired", want: ["open", "close", "stopped expired"] },
    { name: "a lost membership while in the room closes the socket", expireAt: "inside", end: "not_member", want: ["open", "close", "stopped not_member"] },
    { name: "expiry after leaving the room changes nothing", expireAt: "after", end: "expired", want: ["open"] },
  ] as const)("$name", ({ expireAt, end, want }) => {
    const expiry = createExpiry();
    const calls: string[] = [];
    if (expireAt === "before") expiry.expire(end);
    const off = openUnlessExpired(expiry.onExpired, { open: () => calls.push("open"), close: () => calls.push("close") }, (why) => calls.push(`stopped ${why}`));
    if (expireAt === "after") off();
    expiry.expire(end);
    expect(calls).toEqual(want);
  });
});
