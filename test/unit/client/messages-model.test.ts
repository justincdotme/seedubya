import { describe, expect, it } from "vitest";
import type { MessageDto, MessageSummaryDto, SenderDto, UserDto } from "../../../src/shared/protocol";
import type { ApiFailure } from "../../../src/client/net/api";
import {
  chosenRecipient, composeLoadFailure, defaultRecipient, inboxMeta, replyTarget, sendFailureText, sentRecipients, shouldUnmask,
} from "../../../src/client/views/messages-model";

const ME = 7;
const you: SenderDto = { id: ME, username: "you@example.com", callsign: "N0CALL" };
const dad: SenderDto = { id: 9, username: "dad@example.com", callsign: "N1CALL" };
const message = (patch: Partial<MessageDto>): MessageDto => ({
  id: 1, kind: "direct", from: dad, device: null, to: you, createdAt: 0, code: ".. / ...-.-", text: null,
  myState: { readAt: 1, firstUnmaskedAt: null }, recipientState: null, recipients: null, ...patch,
});
const aunt: SenderDto = { id: 11, username: "aunt@example.com", callsign: "N2CALL" };
const network: ApiFailure = { ok: false, status: 0, error: "network" };
const notFound: ApiFailure = { ok: false, status: 404, error: "not_found" };
const user = (id: number, status: UserDto["status"]): UserDto => ({
  id, username: `u${id}@example.com`, callsign: null, status, isAdmin: false, lastActiveAt: null, online: false, inRoom: 0,
});

describe("replyTarget", () => {
  it.each([
    { name: "a received direct message replies to its sender", m: message({}), want: 9 },
    { name: "my own direct message replies to its recipient", m: message({ from: you, to: dad, myState: null }), want: 9 },
    { name: "a room message replies to its sender as a direct message", m: message({ kind: "room", to: null, recipients: [you] }), want: 9 },
    { name: "my own room message has no reply", m: message({ kind: "room", from: you, to: null, myState: null, recipients: [dad] }), want: null },
    { name: "a message to myself replies to me", m: message({ from: you, to: you }), want: ME },
  ])("$name", ({ m, want }) => {
    expect(replyTarget(m, ME)).toBe(want);
  });
});

describe("defaultRecipient", () => {
  const users = [user(ME, "active"), user(9, "active"), user(12, "removed")];
  it.each([
    { name: "the preselected member", wanted: 9, want: 9 },
    { name: "a preselected member who is not active falls back to the first other member", wanted: 12, want: 9 },
    { name: "no preselection picks the first other active member", wanted: null, want: 9 },
  ])("$name", ({ wanted, want }) => {
    expect(defaultRecipient(users, ME, wanted)).toBe(want);
  });

  it("falls back to the member themself when nobody else is active", () => {
    expect(defaultRecipient([user(ME, "active")], ME, null)).toBe(ME);
  });
});

describe("shouldUnmask", () => {
  it.each([
    { name: "first reveal by a recipient", m: message({}), requested: false, want: true },
    { name: "already unmasked earlier", m: message({ myState: { readAt: 1, firstUnmaskedAt: 5 } }), requested: false, want: false },
    { name: "the sender is not a recipient", m: message({ from: you, to: dad, myState: null }), requested: false, want: false },
    { name: "a message to myself counts, because I am its recipient", m: message({ from: you, to: you }), requested: false, want: true },
    { name: "only one call per open message", m: message({}), requested: true, want: false },
  ])("$name", ({ m, requested, want }) => {
    expect(shouldUnmask(m, requested)).toBe(want);
  });
});

describe("sendFailureText", () => {
  it.each([
    { name: "recipient no longer active", failure: { ok: false, status: 400, error: "invalid", field: "to" }, want: "That member can no longer receive messages. Choose another recipient, then press <SK>." },
    { name: "server refused the content", failure: { ok: false, status: 400, error: "invalid", field: "code" }, want: "The server refused this message (code). Fix it, then press <SK> again." },
    { name: "daily limit names the limit and when it resets", failure: { ok: false, status: 429, error: "daily_limit" }, want: "You reached today's limit of 1,000 messages. It resets at 00:00 UTC." },
    { name: "network failure keeps the draft", failure: { ok: false, status: 0, error: "network" }, want: "Could not send. Your message is still here; press <SK> to try again." },
  ] as const)("$name", ({ failure, want }) => {
    expect(sendFailureText(failure)).toBe(want);
  });
});

describe("sentRecipients", () => {
  it.each([
    { name: "a direct message lists its one recipient", m: message({ from: you, to: dad, myState: null }), want: [dad] },
    { name: "a room message lists everyone it went to, not the to field", m: message({ kind: "room", from: you, to: dad, recipients: [dad, aunt] }), want: [dad, aunt] },
    { name: "a room message without a recipient list shows nobody", m: message({ kind: "room", from: you, to: null, recipients: null }), want: [] },
    { name: "a direct message without a recipient shows nobody", m: message({ from: you, to: null }), want: [] },
  ])("$name", ({ m, want }) => {
    expect(sentRecipients(m)).toEqual(want);
  });
});

describe("inboxMeta", () => {
  const at = { now: Date.UTC(2026, 10, 28, 10, 0), utc: true };
  const summary = (patch: Partial<MessageSummaryDto>): MessageSummaryDto => ({
    id: 1, kind: "direct", from: dad, device: null, createdAt: Date.UTC(2026, 10, 28, 9, 12), length: 7, read: false, firstUnmaskedAt: null, ...patch,
  });
  it.each([
    { name: "an unread message today", s: summary({}), want: "UNREAD \u00B7 09:12 \u00B7 7 glyphs" },
    { name: "a read message from yesterday", s: summary({ read: true, createdAt: Date.UTC(2026, 10, 27, 22, 0), length: 3 }), want: "read \u00B7 yesterday \u00B7 3 glyphs" },
  ])("$name", ({ s, want }) => {
    expect(inboxMeta(s, at)).toBe(want);
  });
});

describe("composeLoadFailure", () => {
  it.each([
    { name: "everything loaded shows the composer", original: null, users: null, want: null },
    { name: "a reply to a message that is gone", original: notFound, users: null, want: "That message does not exist." },
    { name: "a reply whose original could not be fetched", original: network, users: null, want: "Could not open the message." },
    { name: "no member list means no recipient to pick", original: null, users: network, want: "Could not load people." },
    { name: "the original's reason comes first when both failed", original: notFound, users: network, want: "That message does not exist." },
  ])("$name", ({ original, users, want }) => {
    expect(composeLoadFailure(original, users)).toBe(want);
  });
});

describe("chosenRecipient", () => {
  const users = [user(ME, "active"), user(9, "active"), user(12, "removed"), user(14, "invited")];
  it.each([
    { name: "an active member", value: "9", want: 9 },
    { name: "myself, for practice", value: String(ME), want: ME },
    { name: "an empty picker never becomes member 0", value: "", want: null },
    { name: "a member removed since the picker was drawn", value: "12", want: null },
    { name: "an invited member who has not joined", value: "14", want: null },
    { name: "an id missing from the list", value: "99", want: null },
  ])("$name", ({ value, want }) => {
    expect(chosenRecipient(value, users)).toBe(want);
  });
});
