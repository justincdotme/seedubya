import { CHAR_TO_CODE, MAX_GLYPHS, parseText, prosignCode } from "./morse";
import type { Glyph, Words } from "./morse";

export const SK_CODE = "...-.-";
export const MAX_CODE_LENGTH = 4000;

const CODE_PATTERN = /^[.-]+( [.-]+)*( \/ [.-]+( [.-]+)*)*$/;
const GLYPH_SEPARATOR = " ";
const WORD_SEPARATOR = " / ";

// Prosigns come last so they replace the punctuation marks that share their codes: keyed AR reads as <AR>, not +.
const READINGS: ReadonlyMap<string, string> = new Map([
  ...Object.entries(CHAR_TO_CODE).map(([character, code]): [string, string] => [code, character]),
  ...["AR", "BT", "KN", "AS", "SK", "CT", "SN", "HH", "SOS", "BK", "CL"].map(
    (letters): [string, string] => [prosignCode(letters), `<${letters}>`],
  ),
]);

export type MessageCheck = { ok: true; words: Words } | { ok: false; field: "code" | "text" };

function nonEmpty(words: Words): Words {
  return words.filter((word) => word.length > 0);
}

export function glyphCount(words: Words): number {
  return words.reduce((count, word) => count + word.length, 0);
}

export function wordsToCode(words: Words): string {
  return nonEmpty(words)
    .map((word) => word.map((glyph) => glyph.code).join(GLYPH_SEPARATOR))
    .join(WORD_SEPARATOR);
}

export function isValidCode(code: string): boolean {
  if (code.length > MAX_CODE_LENGTH || !CODE_PATTERN.test(code)) return false;
  return code.split(GLYPH_SEPARATOR).filter((token) => token !== "/").length <= MAX_GLYPHS;
}

export function codeToWords(code: string): Words | null {
  if (!isValidCode(code)) return null;
  return code
    .split(WORD_SEPARATOR)
    .map((word) => word.split(GLYPH_SEPARATOR).map((glyphCode): Glyph => ({ code: glyphCode, text: null })));
}

export function readGlyph(code: string): string {
  return READINGS.get(code) ?? "?";
}

export function glyphText(glyph: Glyph): string {
  return glyph.text ?? readGlyph(glyph.code);
}

export function wordsToText(words: Words): string {
  return nonEmpty(words)
    .map((word) => word.map(glyphText).join(""))
    .join(" ");
}

export function endsWithSK(words: Words): boolean {
  return nonEmpty(words).at(-1)?.at(-1)?.code === SK_CODE;
}

export function checkMessage(code: unknown, text: unknown): MessageCheck {
  if (typeof code !== "string") return { ok: false, field: "code" };
  const keyed = codeToWords(code);
  // A message that is only <SK> carries nothing, so it is refused like a missing ending.
  if (keyed === null || !endsWithSK(keyed) || glyphCount(keyed) < 2) return { ok: false, field: "code" };
  if (text === null || text === undefined || text === "") return { ok: true, words: keyed };
  if (typeof text !== "string") return { ok: false, field: "text" };
  const typed = parseText(text);
  if (typed.errors.length > 0 || wordsToCode(typed.words) !== code) return { ok: false, field: "text" };
  return { ok: true, words: typed.words };
}
