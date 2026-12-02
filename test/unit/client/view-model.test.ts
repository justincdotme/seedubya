import { describe, expect, it } from "vitest";
import { glyphText } from "../../../src/shared/code";
import type { UserDto } from "../../../src/shared/protocol";
import { callsignError, messageWords, presenceText, senderLabel } from "../../../src/client/ui/view-model";

const NOW = Date.UTC(2026, 10, 28, 10, 0, 0);
const user = (patch: Partial<UserDto>): UserDto => ({
  id: 9, username: "dad@example.com", callsign: "N1CALL", status: "active",
  isAdmin: false, lastActiveAt: NOW - 2 * 3_600_000, online: false, inRoom: 0, ...patch,
});

describe("senderLabel", () => {
  it.each([
    { name: "callsign, username and nickname", sender: { username: "dad@example.com", callsign: "N1CALL" }, device: "Shack", want: "N1CALL - dad@example.com - Shack" },
    { name: "empty nickname is left off", sender: { username: "dad@example.com", callsign: "N1CALL" }, device: "", want: "N1CALL - dad@example.com" },
    { name: "null nickname is left off", sender: { username: "dad@example.com", callsign: "N1CALL" }, device: null, want: "N1CALL - dad@example.com" },
    { name: "no callsign shows the username alone", sender: { username: "friend@example.com", callsign: null }, device: undefined, want: "friend@example.com" },
  ])("$name", ({ sender, device, want }) => {
    expect(senderLabel(sender, device)).toBe(want);
  });
});

describe("messageWords", () => {
  it.each([
    { name: "typed text keeps what the sender wrote", code: ".-.-. / ...-.-", text: "<AR> <SK>", want: ["<AR>", "<SK>"] },
    { name: "keyed code uses the reading, with ? for an unknown group", code: "-.-. --.-- / ...-.-", text: null, want: ["C?", "<SK>"] },
    { name: "text that disagrees with its code falls back to the reading", code: ".- / ...-.-", text: "B <SK>", want: ["A", "<SK>"] },
    { name: "an invalid code renders nothing", code: "abc", text: null, want: [] },
  ])("$name", ({ code, text, want }) => {
    const words = messageWords(code, text);
    expect(words.map((w) => w.map(glyphText).join(""))).toEqual(want);
  });
});

describe("presenceText", () => {
  it.each([
    { name: "invited", u: user({ status: "invited", callsign: null }), want: "invited" },
    { name: "removed", u: user({ status: "removed" }), want: "removed" },
    { name: "online", u: user({ online: true }), want: "online" },
    { name: "offline shows last active", u: user({}), want: "last active 2 h ago" },
  ])("$name", ({ u, want }) => {
    expect(presenceText(u, NOW)).toBe(want);
  });
});

describe("callsignError", () => {
  it.each([
    { name: "taken", failure: { ok: false, status: 409, error: "conflict", field: "callsign" }, want: "That callsign is taken." },
    { name: "invalid", failure: { ok: false, status: 400, error: "invalid", field: "callsign" }, want: "3 to 10 characters: A to Z, 0 to 9 and /." },
    { name: "network failure is not blamed on the input", failure: { ok: false, status: 0, error: "network" }, want: "Could not save. Try again." },
  ] as const)("$name", ({ failure, want }) => {
    expect(callsignError(failure)).toBe(want);
  });
});
