import { describe, expect, it } from "vitest";
import {
  checkMessage,
  codeToWords,
  endsWithSK,
  glyphCount,
  glyphText,
  isValidCode,
  readGlyph,
  wordsToCode,
  wordsToText,
} from "../../../src/shared/code";
import { parseText } from "../../../src/shared/morse";
import type { Words } from "../../../src/shared/morse";

function typed(input: string): Words {
  return parseText(input).words;
}

function keyed(code: string): Words {
  const words = codeToWords(code);
  if (words === null) throw new Error(`test setup used an invalid code: ${code}`);
  return words;
}

const sk = { code: "...-.-", text: "<SK>" };

describe("wordsToCode", () => {
  it.each([
    { name: "a two-word message", input: "WAS U", code: ".-- .- ... / ..-" },
    { name: "a prosign attached to a word", input: "TEST<SK> 73", code: "- . ... - ...-.- / --... ...--" },
    {
      name: "a call with a closing prosign",
      input: "CQ DE N0CALL <AR>",
      code: "-.-. --.- / -.. . / -. ----- -.-. .- .-.. .-.. / .-.-.",
    },
  ])("writes $name", ({ input, code }) => {
    expect(wordsToCode(typed(input))).toBe(code);
  });

  it("skips empty words", () => {
    expect(wordsToCode([[{ code: ".", text: "E" }], [], [sk], []])).toBe(". / ...-.-");
  });
});

describe("codeToWords", () => {
  it("splits glyphs and words and leaves the text null", () => {
    expect(codeToWords(".-- .- / ..-")).toEqual([
      [{ code: ".--", text: null }, { code: ".-", text: null }],
      [{ code: "..-", text: null }],
    ]);
  });

  it("returns null for an invalid code", () => {
    expect(codeToWords("..  .")).toBeNull();
  });
});

describe("glyphCount", () => {
  it.each([
    { name: "typed words with a prosign", words: typed("TEST<SK> 73"), count: 7 },
    { name: "keyed words", words: keyed("- . ... - ...-.- / --... ...--"), count: 7 },
  ])("counts $name", ({ words, count }) => {
    expect(glyphCount(words)).toBe(count);
  });
});

describe("isValidCode", () => {
  const atLimitChars = [...Array<string>(399).fill("........."), ".........."].join(" ");
  const overLimitChars = [...Array<string>(399).fill("........."), "..........."].join(" ");

  it.each([
    { name: "one dit", code: "." },
    { name: "a two-word code", code: ".-- .- ... / ..-" },
    { name: "a lone SK", code: "...-.-" },
    { name: "exactly 500 glyphs", code: Array<string>(500).fill(".").join(" ") },
    { name: "exactly 4000 characters", code: atLimitChars },
  ])("accepts $name", ({ code }) => {
    expect(isValidCode(code)).toBe(true);
  });

  it.each([
    { name: "an empty string", code: "" },
    { name: "a double space", code: ".-  ..." },
    { name: "a leading space", code: " .-" },
    { name: "a trailing space", code: ".- " },
    { name: "a leading word separator", code: "/ .-" },
    { name: "a trailing word separator", code: ".- /" },
    { name: "a trailing word separator with its space", code: "...-.- / " },
    { name: "two word separators in a row", code: ".- / / ..." },
    { name: "a slash without spaces", code: ".-/..." },
    { name: "a letter", code: ".x" },
    { name: "an underscore", code: ".- _" },
    { name: "a newline", code: ".-\n..." },
    { name: "a tab", code: ".-\t..." },
    { name: "501 glyphs", code: Array<string>(501).fill(".").join(" ") },
    { name: "4001 characters with only 400 glyphs", code: overLimitChars },
  ])("refuses $name", ({ code }) => {
    expect(isValidCode(code)).toBe(false);
  });

  it("builds the length fixtures at the intended sizes", () => {
    expect(atLimitChars).toHaveLength(4000);
    expect(overLimitChars).toHaveLength(4001);
  });
});

describe("readGlyph", () => {
  it.each([
    { name: "a letter", code: ".-", reading: "A" },
    { name: "a digit", code: "-----", reading: "0" },
    { name: "a comma", code: "--..--", reading: "," },
    { name: "a closing parenthesis", code: "-.--.-", reading: ")" },
    { name: "the question mark code", code: "..--..", reading: "?" },
    { name: "AR, shared with +", code: ".-.-.", reading: "<AR>" },
    { name: "BT, shared with =", code: "-...-", reading: "<BT>" },
    { name: "KN, shared with (", code: "-.--.", reading: "<KN>" },
    { name: "AS, shared with &", code: ".-...", reading: "<AS>" },
    { name: "SK", code: "...-.-", reading: "<SK>" },
    { name: "CT", code: "-.-.-", reading: "<CT>" },
    { name: "SN", code: "...-.", reading: "<SN>" },
    { name: "HH", code: "........", reading: "<HH>" },
    { name: "SOS", code: "...---...", reading: "<SOS>" },
    { name: "BK", code: "-...-.-", reading: "<BK>" },
    { name: "CL", code: "-.-..-..", reading: "<CL>" },
    { name: "an unknown group", code: ".......", reading: "?" },
    { name: "another unknown group", code: "--.--", reading: "?" },
  ])("reads $name", ({ code, reading }) => {
    expect(readGlyph(code)).toBe(reading);
  });
});

describe("glyphText and wordsToText", () => {
  it.each([
    { name: "typed text wins over the reading", glyph: { code: ".-.-.", text: "+" }, text: "+" },
    { name: "a keyed glyph uses the reading", glyph: { code: ".-.-.", text: null }, text: "<AR>" },
  ])("$name", ({ glyph, text }) => {
    expect(glyphText(glyph)).toBe(text);
  });

  it("joins glyphs and puts one space between words", () => {
    expect(wordsToText(typed("hello   world"))).toBe("HELLO WORLD");
  });

  it("skips empty words", () => {
    expect(wordsToText([[{ code: ".", text: "E" }], [], [{ code: "-", text: null }]])).toBe("E T");
  });
});

describe("round trip of a typed message", () => {
  it.each([
    { name: "a call", input: "CQ DE N0CALL <AR>", reading: "CQ DE N0CALL <AR>" },
    { name: "a plus sign reads back as AR", input: "1+1", reading: "1<AR>1" },
    { name: "an open parenthesis reads back as KN", input: "(73)", reading: "<KN>73)" },
    { name: "an alias reads back as its prosign", input: "BYE <VA>", reading: "BYE <SK>" },
  ])("keeps the code and reads $name", ({ input, reading }) => {
    const code = wordsToCode(typed(input));
    const words = keyed(code);
    expect(wordsToCode(words)).toBe(code);
    expect(wordsToText(words)).toBe(reading);
  });
});

describe("endsWithSK", () => {
  it.each([
    { name: "typed SK as its own word", words: typed("TEST <SK>"), ends: true },
    { name: "typed SK attached to a word", words: typed("TEST<SK>"), ends: true },
    { name: "typed VA", words: typed("TEST <VA>"), ends: true },
    { name: "keyed SK", words: keyed("- / ...-.-"), ends: true },
    { name: "SK followed by an empty word", words: [[sk], []], ends: true },
    { name: "S and K typed as two glyphs", words: typed("SK"), ends: false },
    { name: "S and K inside ASK", words: typed("ASK"), ends: false },
    { name: "S and K as two words", words: typed("S K"), ends: false },
    { name: "S and K keyed as two glyphs", words: keyed("... -.-"), ends: false },
    { name: "SK that is not last", words: typed("<SK> TEST"), ends: false },
    { name: "no words", words: [], ends: false },
  ])("is $ends for $name", ({ words, ends }) => {
    expect(endsWithSK(words)).toBe(ends);
  });
});

describe("checkMessage", () => {
  const hiSk = ".... .. / ...-.-";

  it.each([
    {
      name: "a typed message",
      code: hiSk,
      text: "HI <SK>",
      words: [[{ code: "....", text: "H" }, { code: "..", text: "I" }], [sk]],
    },
    {
      name: "typed lowercase with extra spaces and an alias",
      code: hiSk,
      text: "hi  <va>",
      words: [[{ code: "....", text: "H" }, { code: "..", text: "I" }], [{ code: "...-.-", text: "<VA>" }]],
    },
    {
      name: "typed SK attached to a word",
      code: ".... .. ...-.-",
      text: "HI<SK>",
      words: [[{ code: "....", text: "H" }, { code: "..", text: "I" }, sk]],
    },
    {
      name: "a keyed message",
      code: hiSk,
      text: null,
      words: [[{ code: "....", text: null }, { code: "..", text: null }], [{ code: "...-.-", text: null }]],
    },
    {
      name: "an empty text treated as null",
      code: hiSk,
      text: "",
      words: [[{ code: "....", text: null }, { code: "..", text: null }], [{ code: "...-.-", text: null }]],
    },
    {
      name: "a missing text treated as null",
      code: hiSk,
      text: undefined,
      words: [[{ code: "....", text: null }, { code: "..", text: null }], [{ code: "...-.-", text: null }]],
    },
  ])("accepts $name", ({ code, text, words }) => {
    expect(checkMessage(code, text)).toEqual({ ok: true, words });
  });

  it.each([
    { name: "a code that is a number", code: 42, text: null, field: "code" },
    { name: "a code that is null", code: null, text: "HI <SK>", field: "code" },
    { name: "an invalid code", code: ".... ..  / ...-.-", text: null, field: "code" },
    { name: "a code that is only SK", code: "...-.-", text: null, field: "code" },
    { name: "a typed message that is only SK", code: "...-.-", text: "<SK>", field: "code" },
    { name: "a code not ending in SK", code: ".... ..", text: null, field: "code" },
    { name: "a code ending in S and K as two glyphs", code: ".... .. / ... -.-", text: "HI SK", field: "code" },
    { name: "a bad code with bad text", code: ".x", text: "~", field: "code" },
    { name: "text that does not parse", code: hiSk, text: "HI <SK", field: "text" },
    { name: "text whose code differs", code: hiSk, text: "HO <SK>", field: "text" },
    { name: "text whose word break differs", code: ".... .. ...-.-", text: "HI <SK>", field: "text" },
    { name: "text that is a number", code: hiSk, text: 5, field: "text" },
  ])("refuses $name", ({ code, text, field }) => {
    expect(checkMessage(code, text)).toEqual({ ok: false, field });
  });
});
