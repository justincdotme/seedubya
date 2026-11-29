import { describe, expect, it } from "vitest";
import type { MessageDto, SenderDto, UserDto } from "../../../src/shared/protocol";
import { defaultRecipient, replyTarget, sendFailureText, shouldUnmask } from "../../../src/client/views/messages-model";

const ME = 7;
const you: SenderDto = { id: ME, username: "you@example.com", callsign: "N0CALL" };
const dad: SenderDto = { id: 9, username: "dad@example.com", callsign: "N1CALL" };
const message = (patch: Partial<MessageDto>): MessageDto => ({
  id: 1, kind: "direct", from: dad, device: null, to: you, createdAt: 0, code: ".. / ...-.-", text: null,
  myState: { readAt: 1, firstUnmaskedAt: null }, recipientState: null, recipients: null, ...patch,
});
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
    { name: "network failure keeps the draft", failure: { ok: false, status: 0, error: "network" }, want: "Could not send. Your message is still here; press <SK> to try again." },
  ] as const)("$name", ({ failure, want }) => {
    expect(sendFailureText(failure)).toBe(want);
  });
});
