import { describe, expect, it } from "vitest";
import type { RoomEntry, UserDto } from "../../../src/shared/protocol";
import { createExpiry } from "../../../src/client/expiry";
import {
  awayMembers, cardStatus, codeToSymbols, connLabel, createRevealQueue, needsUserReload, openUnlessExpired, roomRows, unmaskTargets,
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

describe("openUnlessExpired", () => {
  it.each([
    { name: "a session that expired before mounting never connects", expireAt: "before", want: ["close", "stopped"] },
    { name: "expiry while in the room closes the socket", expireAt: "inside", want: ["open", "close", "stopped"] },
    { name: "expiry after leaving the room changes nothing", expireAt: "after", want: ["open"] },
  ] as const)("$name", ({ expireAt, want }) => {
    const expiry = createExpiry();
    const calls: string[] = [];
    if (expireAt === "before") expiry.expire();
    const off = openUnlessExpired(expiry.onExpired, { open: () => calls.push("open"), close: () => calls.push("close") }, () => calls.push("stopped"));
    if (expireAt === "after") off();
    expiry.expire();
    expect(calls).toEqual(want);
  });
});
