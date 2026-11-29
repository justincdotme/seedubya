import { MAX_GLYPHS, parseText, type Glyph, type ParseError } from "../../shared/morse";

export function visibleErrors(errors: readonly ParseError[], text: string): ParseError[] {
  return errors.filter((e) => {
    if (e.reason === "empty") return false;
    if (e.reason === "prosign_unclosed" && !/\s/.test(text.slice(e.index))) return false;
    return true;
  });
}

export function errorText(error: ParseError, text: string): string {
  switch (error.reason) {
    case "unsupported":
      return `Not a Morse character: ${text.slice(error.index, error.index + error.length)}`;
    case "prosign_unclosed":
      return "A prosign needs its closing >.";
    case "prosign_letters":
      return "Only letters go between < and >.";
    case "prosign_length":
      return "A prosign has 2 to 8 letters.";
    case "too_long":
      return "Longer than 500 characters, counting <SK>.";
    case "empty":
      return "Nothing to send yet.";
  }
}

// Not clamped, so a draft past the limit reads as over it, matching the too-long error.
export function glyphCounter(count: number): string {
  return `${count} / ${MAX_GLYPHS}`;
}

// Ctrl+Enter typed into another field, such as the callsign box beside Write at desktop width, belongs to that field.
export function shortcutAllowed(focus: { tagName: string; isContentEditable: boolean } | null, insideComposer: boolean): boolean {
  if (!focus || insideComposer) return true;
  return !focus.isContentEditable && focus.tagName !== "INPUT" && focus.tagName !== "TEXTAREA";
}

// Only text added at the end sounds, so a deletion, a paste over earlier text or an edit in the middle never replays the message.
export function glyphsToSound(before: string, after: string): Glyph[] {
  if (!after.startsWith(before)) return [];
  const had = parseText(before).words.flat().length;
  return parseText(after).words.flat().slice(had);
}
