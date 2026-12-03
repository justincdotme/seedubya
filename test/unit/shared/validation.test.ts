import { describe, expect, it } from "vitest";
import { normalizeCallsign, normalizeEmail, parseNickname } from "../../../src/shared/validation";

describe("normalizeEmail", () => {
  it.each([
    { name: "a plain address", input: "you@example.com", expected: "you@example.com" },
    { name: "trimmed and lowercased", input: "  You@Example.COM \n", expected: "you@example.com" },
    { name: "a plus tag and a subdomain", input: "dad+cw@mail.example.com", expected: "dad+cw@mail.example.com" },
  ])("accepts $name", ({ input, expected }) => {
    expect(normalizeEmail(input)).toBe(expected);
  });

  it.each([
    { name: "an empty string", input: "" },
    { name: "spaces only", input: "   " },
    { name: "no at sign", input: "you" },
    { name: "no domain", input: "you@" },
    { name: "no local part", input: "@example.com" },
    { name: "a domain without a dot", input: "you@example" },
    { name: "two at signs", input: "you@@example.com" },
    { name: "a space in the local part", input: "you @example.com" },
    { name: "a space in the domain", input: "you@exa mple.com" },
    { name: "a leading dot in the domain", input: "you@.example.com" },
    { name: "a trailing dot in the domain", input: "you@example.com." },
    { name: "over 254 characters", input: `${"a".repeat(250)}@example.com` },
    { name: "a number", input: 42 },
    { name: "null", input: null },
    { name: "undefined", input: undefined },
  ])("refuses $name", ({ input }) => {
    expect(normalizeEmail(input)).toBeNull();
  });
});

describe("normalizeCallsign", () => {
  it.each([
    { name: "an uppercase callsign", input: "N0CALL", expected: "N0CALL" },
    { name: "trimmed and uppercased", input: " n0call ", expected: "N0CALL" },
    { name: "a slash suffix", input: "N1CALL/P", expected: "N1CALL/P" },
    { name: "three characters", input: "AB1", expected: "AB1" },
    { name: "ten characters", input: "ABCDEFGHIJ", expected: "ABCDEFGHIJ" },
  ])("accepts $name", ({ input, expected }) => {
    expect(normalizeCallsign(input)).toBe(expected);
  });

  it.each([
    { name: "two characters", input: "AB" },
    { name: "eleven characters", input: "ABCDEFGHIJK" },
    { name: "a dash", input: "N0-CALL" },
    { name: "an inner space", input: "N0 CALL" },
    { name: "a dotless i", input: "n0cal\u0131" },
    { name: "a long s", input: "\u017Fk1" },
    { name: "an empty string", input: "" },
    { name: "a number", input: 7 },
    { name: "null", input: null },
  ])("refuses $name", ({ input }) => {
    expect(normalizeCallsign(input)).toBeNull();
  });
});

describe("parseNickname", () => {
  it.each([
    { name: "null", input: null, value: null },
    { name: "an empty string", input: "", value: null },
    { name: "spaces only", input: "    ", value: null },
    { name: "a word", input: "Phone", value: "Phone" },
    { name: "outer spaces trimmed, inner space kept", input: "  My Phone  ", value: "My Phone" },
    { name: "a dash and a digit", input: "Shack-2", value: "Shack-2" },
    { name: "sixteen characters", input: "a".repeat(16), value: "a".repeat(16) },
    { name: "sixteen characters inside spaces", input: `  ${"a".repeat(16)}  `, value: "a".repeat(16) },
  ])("accepts $name", ({ input, value }) => {
    expect(parseNickname(input)).toEqual({ ok: true, value });
  });

  it.each([
    { name: "seventeen characters", input: "a".repeat(17) },
    { name: "punctuation", input: "Phone!" },
    { name: "an underscore", input: "Phone_1" },
    { name: "an accented letter", input: "T\u00e9l\u00e9phone" },
    { name: "a tab", input: "Phone\tA" },
    { name: "a number", input: 5 },
  ])("refuses $name", ({ input }) => {
    expect(parseNickname(input)).toEqual({ ok: false });
  });
});
