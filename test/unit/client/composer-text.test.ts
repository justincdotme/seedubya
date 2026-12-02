import { describe, expect, it } from "vitest";
import type { ParseError } from "../../../src/shared/morse";
import { errorText, glyphCounter, glyphsToSound, shortcutAllowed, visibleErrors } from "../../../src/client/ui/composer-text";

const err = (reason: ParseError["reason"], index: number, length: number): ParseError => ({ reason, index, length });

describe("visibleErrors", () => {
  it.each([
    { name: "a prosign still being typed at the end is not an error yet", text: "CQ <S", errors: [err("prosign_unclosed", 3, 2)], want: 0 },
    { name: "an unclosed prosign followed by more words is shown", text: "CQ <S DE", errors: [err("prosign_unclosed", 3, 5)], want: 1 },
    { name: "empty is never shown, the counter already says 0", text: "", errors: [err("empty", 0, 0)], want: 0 },
    { name: "an unsupported character is shown", text: "HI \u00E9", errors: [err("unsupported", 3, 1)], want: 1 },
  ])("$name", ({ text, errors, want }) => {
    expect(visibleErrors(errors, text)).toHaveLength(want);
  });
});

describe("errorText", () => {
  it.each([
    { name: "names the offending character", error: err("unsupported", 3, 1), text: "HI #", want: "Not a Morse character: #" },
    { name: "unclosed prosign", error: err("prosign_unclosed", 0, 3), text: "<SK X", want: "A prosign needs its closing >." },
    { name: "non-letters inside a prosign", error: err("prosign_letters", 0, 4), text: "<12>", want: "Only letters go between < and >." },
    { name: "prosign length", error: err("prosign_length", 0, 3), text: "<A>", want: "A prosign has 2 to 8 letters." },
    { name: "too long", error: err("too_long", 500, 3), text: "", want: "Longer than 500 characters, counting <SK>." },
  ])("$name", ({ error, text, want }) => {
    expect(errorText(error, text)).toBe(want);
  });
});

describe("shortcutAllowed", () => {
  const focus = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable });
  it.each([
    { name: "nothing focused, as after keying with the keyboard", f: null, inside: false, want: true },
    { name: "the page body", f: focus("BODY"), inside: false, want: true },
    { name: "the composer's own text box", f: focus("TEXTAREA"), inside: true, want: true },
    { name: "a button outside the composer", f: focus("BUTTON"), inside: false, want: true },
    { name: "the callsign field beside Write", f: focus("INPUT"), inside: false, want: false },
    { name: "a textarea outside the composer", f: focus("TEXTAREA"), inside: false, want: false },
    { name: "an editable region outside the composer", f: focus("DIV", true), inside: false, want: false },
  ])("$name", ({ f, inside, want }) => {
    expect(shortcutAllowed(f, inside)).toBe(want);
  });
});

describe("glyphCounter", () => {
  it.each([
    { name: "an empty draft", count: 0, want: "0 / 500" },
    { name: "one short of the limit, where only <SK> fits", count: 499, want: "499 / 500" },
    { name: "typed past the limit is not clamped, so it agrees with the too-long error", count: 512, want: "512 / 500" },
  ])("$name", ({ count, want }) => {
    expect(glyphCounter(count)).toBe(want);
  });
});

describe("glyphsToSound", () => {
  it.each([
    { name: "the first letter typed", before: "", after: "C", want: ["C"] },
    { name: "a letter typed at the end", before: "CQ", after: "CQD", want: ["D"] },
    { name: "a space typed at the end adds no glyph", before: "CQ", after: "CQ ", want: [] },
    { name: "a prosign sounds when its > is typed", before: "CQ <S", after: "CQ <SK>", want: ["<SK>"] },
    { name: "a letter typed after an error at the end", before: "CQ #", after: "CQ #D", want: ["D"] },
    { name: "backspace at the end", before: "CQ DE", after: "CQ D", want: [] },
    { name: "a letter deleted in the middle", before: "CQ DE", after: "C DE", want: [] },
    { name: "a paste at the end sounds only what it added", before: "CQ", after: "CQ DE K", want: ["D", "E", "K"] },
    { name: "a paste over the whole message", before: "CQ DE", after: "QRZ", want: [] },
    { name: "a paste over the last word", before: "CQ DE", after: "CQ QRZ", want: [] },
    { name: "a letter typed in the middle", before: "CQ K", after: "CQ D K", want: [] },
    { name: "closing a prosign in the middle reveals glyphs that were already there", before: "CQ <DE K", after: "CQ <DE> K", want: [] },
  ])("$name", ({ before, after, want }) => {
    expect(glyphsToSound(before, after).map((glyph) => glyph.text)).toEqual(want);
  });
});
