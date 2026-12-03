export type Glyph = { code: string; text: string | null };
export type Word = Glyph[];
export type Words = Word[];

export const MAX_GLYPHS = 500;

export const CHAR_TO_CODE: Readonly<Record<string, string>> = Object.freeze({
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..",
  J: ".---", K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.",
  S: "...", T: "-", U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
  "0": "-----", "1": ".----", "2": "..---", "3": "...--", "4": "....-",
  "5": ".....", "6": "-....", "7": "--...", "8": "---..", "9": "----.",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "'": ".----.", "!": "-.-.--", "/": "-..-.",
  "(": "-.--.", ")": "-.--.-", "&": ".-...", ":": "---...", ";": "-.-.-.", "=": "-...-",
  "+": ".-.-.", "-": "-....-", "_": "..--.-", '"': ".-..-.", "$": "...-..-", "@": ".--.-.",
});

export type ParseErrorReason =
  | "unsupported" | "prosign_unclosed" | "prosign_letters" | "prosign_length" | "too_long" | "empty";
export type ParseError = { index: number; length: number; reason: ParseErrorReason };
export type ParseResult = { words: Words; errors: ParseError[] };

const WHITESPACE: ReadonlySet<string> = new Set([" ", "\t", "\n", "\r"]);
const ASCII_LETTERS = /^[A-Za-z]+$/;
const PROSIGN_MIN_LETTERS = 2;
const PROSIGN_MAX_LETTERS = 8;

type Located = { glyph: Glyph; start: number; end: number };

export function prosignCode(letters: string): string {
  // Testing before uppercasing stops look-alikes such as a dotless i from becoming I.
  if (!ASCII_LETTERS.test(letters)) throw new RangeError("prosign letters must be ASCII letters");
  return [...letters.toUpperCase()].map((letter) => CHAR_TO_CODE[letter]).join("");
}

function typedCode(character: string): string | undefined {
  // Non-ASCII is refused before uppercasing so a long s cannot fold into S.
  if (character.length !== 1 || character.charCodeAt(0) > 0x7f) return undefined;
  return CHAR_TO_CODE[character.toUpperCase()];
}

function characterAt(input: string, index: number): string {
  return String.fromCodePoint(input.codePointAt(index) ?? 0);
}

function readProsign(letters: string): Glyph | "prosign_letters" | "prosign_length" {
  if (!ASCII_LETTERS.test(letters)) return "prosign_letters";
  if (letters.length < PROSIGN_MIN_LETTERS || letters.length > PROSIGN_MAX_LETTERS) return "prosign_length";
  return { code: prosignCode(letters), text: `<${letters.toUpperCase()}>` };
}

export function parseText(input: string): ParseResult {
  const words: Located[][] = [];
  const errors: ParseError[] = [];
  let word: Located[] = [];
  const endWord = (): void => {
    if (word.length > 0) words.push(word);
    word = [];
  };

  let index = 0;
  while (index < input.length) {
    const character = characterAt(input, index);
    if (WHITESPACE.has(character)) {
      endWord();
      index += 1;
    } else if (character === "<") {
      const close = input.indexOf(">", index + 1);
      if (close === -1) {
        errors.push({ index, length: input.length - index, reason: "prosign_unclosed" });
        break;
      }
      const prosign = readProsign(input.slice(index + 1, close));
      if (typeof prosign === "string") errors.push({ index, length: close + 1 - index, reason: prosign });
      else word.push({ glyph: prosign, start: index, end: close + 1 });
      index = close + 1;
    } else {
      const code = typedCode(character);
      if (code === undefined) errors.push({ index, length: character.length, reason: "unsupported" });
      else word.push({ glyph: { code, text: character.toUpperCase() }, start: index, end: index + 1 });
      index += character.length;
    }
  }
  endWord();

  const located = words.flat();
  const overflow = located[MAX_GLYPHS];
  const last = located[located.length - 1];
  if (overflow !== undefined && last !== undefined) {
    errors.push({ index: overflow.start, length: last.end - overflow.start, reason: "too_long" });
  }
  if (located.length === 0 && errors.length === 0) {
    errors.push({ index: 0, length: input.length, reason: "empty" });
  }
  return { words: words.map((entries) => entries.map((entry) => entry.glyph)), errors };
}
