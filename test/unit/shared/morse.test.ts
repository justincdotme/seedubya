import { describe, expect, it } from "vitest";
import { CHAR_TO_CODE, MAX_GLYPHS, parseText, prosignCode } from "../../../src/shared/morse";
import type { ParseError } from "../../../src/shared/morse";

function wordTexts(input: string): string[] {
  return parseText(input).words.map((word) => word.map((glyph) => glyph.text ?? "").join(""));
}

function glyphTotal(input: string): number {
  return parseText(input).words.flat().length;
}

describe("CHAR_TO_CODE", () => {
  it.each([
    ["A", ".-"], ["B", "-..."], ["C", "-.-."], ["D", "-.."], ["E", "."], ["F", "..-."],
    ["G", "--."], ["H", "...."], ["I", ".."], ["J", ".---"], ["K", "-.-"], ["L", ".-.."],
    ["M", "--"], ["N", "-."], ["O", "---"], ["P", ".--."], ["Q", "--.-"], ["R", ".-."],
    ["S", "..."], ["T", "-"], ["U", "..-"], ["V", "...-"], ["W", ".--"], ["X", "-..-"],
    ["Y", "-.--"], ["Z", "--.."],
    ["0", "-----"], ["1", ".----"], ["2", "..---"], ["3", "...--"], ["4", "....-"],
    ["5", "....."], ["6", "-...."], ["7", "--..."], ["8", "---.."], ["9", "----."],
    [".", ".-.-.-"], [",", "--..--"], ["?", "..--.."], ["'", ".----."], ["!", "-.-.--"],
    ["/", "-..-."], ["(", "-.--."], [")", "-.--.-"], ["&", ".-..."], [":", "---..."],
    [";", "-.-.-."], ["=", "-...-"], ["+", ".-.-."], ["-", "-....-"], ["_", "..--.-"],
    ['"', ".-..-."], ["$", "...-..-"], ["@", ".--.-."],
  ])("maps %s to %s", (character, code) => {
    expect(CHAR_TO_CODE[character]).toBe(code);
  });

  it("holds exactly 54 characters with no two sharing a code", () => {
    expect(Object.keys(CHAR_TO_CODE)).toHaveLength(54);
    expect(new Set(Object.values(CHAR_TO_CODE)).size).toBe(54);
  });
});

describe("prosignCode", () => {
  it.each([
    { name: "SK", letters: "SK", code: "...-.-" },
    { name: "VA, the alias of SK", letters: "VA", code: "...-.-" },
    { name: "lowercase letters", letters: "sk", code: "...-.-" },
    { name: "KN", letters: "KN", code: "-.--." },
    { name: "BK", letters: "BK", code: "-...-.-" },
    { name: "CL", letters: "CL", code: "-.-..-.." },
    { name: "SOS", letters: "SOS", code: "...---..." },
  ])("joins the letter codes for $name", ({ letters, code }) => {
    expect(prosignCode(letters)).toBe(code);
  });

  it.each([
    { name: "a digit", letters: "S1" },
    { name: "a dotless i", letters: "S\u0131" },
  ])("throws for $name", ({ letters }) => {
    expect(() => prosignCode(letters)).toThrow(RangeError);
  });
});

describe("parseText normalization", () => {
  it.each([
    { name: "lowercase is uppercased", input: "cq de n0call", words: ["CQ", "DE", "N0CALL"] },
    { name: "mixed case is uppercased", input: "MiXeD", words: ["MIXED"] },
    { name: "leading and trailing spaces are dropped", input: "  HI  ", words: ["HI"] },
    { name: "a run of spaces is one word gap", input: "HI    THERE", words: ["HI", "THERE"] },
    { name: "newlines are word gaps", input: "HI\n\nTHERE", words: ["HI", "THERE"] },
    { name: "tabs and carriage returns are word gaps", input: "A \t\r\n B", words: ["A", "B"] },
  ])("$name", ({ input, words }) => {
    expect(parseText(input).errors).toEqual([]);
    expect(wordTexts(input)).toEqual(words);
  });

  it("gives each typed glyph its code and its uppercase text", () => {
    expect(parseText("Hi 5")).toEqual({
      words: [
        [{ code: "....", text: "H" }, { code: "..", text: "I" }],
        [{ code: ".....", text: "5" }],
      ],
      errors: [],
    });
  });
});

describe("parseText supported characters", () => {
  const supported = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?'!/()&:;=+-_\"$@";

  it.each([...supported])("accepts %s", (character) => {
    expect(parseText(character)).toEqual({
      words: [[{ code: CHAR_TO_CODE[character], text: character }]],
      errors: [],
    });
  });

  it.each([..."abcdefghijklmnopqrstuvwxyz"])("accepts lowercase %s as its uppercase letter", (letter) => {
    const upper = letter.toUpperCase();
    expect(parseText(letter).words).toEqual([[{ code: CHAR_TO_CODE[upper], text: upper }]]);
  });
});

describe("parseText prosigns", () => {
  it.each([
    { name: "SK", input: "<SK>", words: [[{ code: "...-.-", text: "<SK>" }]] },
    { name: "VA, lowercase", input: "<va>", words: [[{ code: "...-.-", text: "<VA>" }]] },
    { name: "AR", input: "<AR>", words: [[{ code: ".-.-.", text: "<AR>" }]] },
    { name: "HH", input: "<HH>", words: [[{ code: "........", text: "<HH>" }]] },
    { name: "SOS", input: "<SOS>", words: [[{ code: "...---...", text: "<SOS>" }]] },
    { name: "eight letters", input: "<EEEEEEEE>", words: [[{ code: "........", text: "<EEEEEEEE>" }]] },
    {
      name: "attached to a word",
      input: "TEST<SK>",
      words: [[
        { code: "-", text: "T" },
        { code: ".", text: "E" },
        { code: "...", text: "S" },
        { code: "-", text: "T" },
        { code: "...-.-", text: "<SK>" },
      ]],
    },
  ])("parses $name as one glyph", ({ input, words }) => {
    expect(parseText(input)).toEqual({ words, errors: [] });
  });

  it("keeps a standalone prosign as its own word", () => {
    expect(wordTexts("HI <BT> 73")).toEqual(["HI", "<BT>", "73"]);
  });
});

describe("parseText errors", () => {
  const cases: { name: string; input: string; errors: ParseError[]; words: string[] }[] = [
    {
      name: "an unsupported ASCII character",
      input: "HI~",
      errors: [{ index: 2, length: 1, reason: "unsupported" }],
      words: ["HI"],
    },
    {
      name: "each unsupported character separately",
      input: "A#B%",
      errors: [
        { index: 1, length: 1, reason: "unsupported" },
        { index: 3, length: 1, reason: "unsupported" },
      ],
      words: ["AB"],
    },
    {
      name: "a lone closing bracket",
      input: "A>",
      errors: [{ index: 1, length: 1, reason: "unsupported" }],
      words: ["A"],
    },
    {
      name: "a position counted from the text as typed",
      input: "  HI~",
      errors: [{ index: 4, length: 1, reason: "unsupported" }],
      words: ["HI"],
    },
    {
      name: "a position after newlines",
      input: "hi\n\n#",
      errors: [{ index: 4, length: 1, reason: "unsupported" }],
      words: ["HI"],
    },
    {
      name: "a dotless i, which uppercases to I",
      input: "\u0131",
      errors: [{ index: 0, length: 1, reason: "unsupported" }],
      words: [],
    },
    {
      name: "a long s, which uppercases to S",
      input: "TEST \u017F",
      errors: [{ index: 5, length: 1, reason: "unsupported" }],
      words: ["TEST"],
    },
    {
      name: "an accented letter",
      input: "caf\u00e9",
      errors: [{ index: 3, length: 1, reason: "unsupported" }],
      words: ["CAF"],
    },
    {
      name: "a character outside the Basic Multilingual Plane",
      input: "A\u{1D400}B",
      errors: [{ index: 1, length: 2, reason: "unsupported" }],
      words: ["AB"],
    },
    {
      name: "a non-breaking space, which is not a word gap",
      input: "A\u00a0B",
      errors: [{ index: 1, length: 1, reason: "unsupported" }],
      words: ["AB"],
    },
    {
      name: "an unclosed prosign",
      input: "HI <SK",
      errors: [{ index: 3, length: 3, reason: "prosign_unclosed" }],
      words: ["HI"],
    },
    {
      name: "a lone opening bracket",
      input: "<",
      errors: [{ index: 0, length: 1, reason: "prosign_unclosed" }],
      words: [],
    },
    {
      name: "an empty prosign",
      input: "HI <> X",
      errors: [{ index: 3, length: 2, reason: "prosign_letters" }],
      words: ["HI", "X"],
    },
    {
      name: "a space inside a prosign",
      input: "<S K>",
      errors: [{ index: 0, length: 5, reason: "prosign_letters" }],
      words: [],
    },
    {
      name: "a digit inside a prosign",
      input: "<S1>",
      errors: [{ index: 0, length: 4, reason: "prosign_letters" }],
      words: [],
    },
    {
      name: "a dotless i inside a prosign",
      input: "<S\u0131>",
      errors: [{ index: 0, length: 4, reason: "prosign_letters" }],
      words: [],
    },
    {
      name: "a one-letter prosign",
      input: "<A> B",
      errors: [{ index: 0, length: 3, reason: "prosign_length" }],
      words: ["B"],
    },
    {
      name: "a nine-letter prosign",
      input: "<ABCDEFGHI>",
      errors: [{ index: 0, length: 11, reason: "prosign_length" }],
      words: [],
    },
    {
      name: "an empty input",
      input: "",
      errors: [{ index: 0, length: 0, reason: "empty" }],
      words: [],
    },
    {
      name: "whitespace only",
      input: "   \n ",
      errors: [{ index: 0, length: 5, reason: "empty" }],
      words: [],
    },
  ];

  it.each(cases)("reports $name", ({ input, errors, words }) => {
    expect(parseText(input).errors).toEqual(errors);
    expect(wordTexts(input)).toEqual(words);
  });
});

describe("parseText glyph limit", () => {
  it.each([
    { name: "500 letters", input: "E".repeat(MAX_GLYPHS), glyphs: 500, errors: [] },
    {
      name: "501 letters",
      input: "E".repeat(501),
      glyphs: 501,
      errors: [{ index: 500, length: 1, reason: "too_long" }],
    },
    { name: "499 letters and a prosign", input: `${"E".repeat(499)}<SK>`, glyphs: 500, errors: [] },
    {
      name: "500 letters and a prosign",
      input: `${"E".repeat(500)}<SK>`,
      glyphs: 501,
      errors: [{ index: 500, length: 4, reason: "too_long" }],
    },
    {
      name: "501 one-letter words with a trailing space",
      input: "E ".repeat(501),
      glyphs: 501,
      errors: [{ index: 1000, length: 1, reason: "too_long" }],
    },
  ])("counts $name", ({ input, glyphs, errors }) => {
    expect(glyphTotal(input)).toBe(glyphs);
    expect(parseText(input).errors).toEqual(errors);
  });
});
