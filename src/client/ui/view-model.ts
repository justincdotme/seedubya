import { codeToWords, wordsToCode } from "../../shared/code";
import { parseText, type Words } from "../../shared/morse";
import { DAILY_SAVE_LIMIT, type UserDto } from "../../shared/protocol";
import { formatAgo } from "../clock";
import type { ApiFailure } from "../net/api";

export type Named = { username: string; callsign: string | null };

export const DAILY_LIMIT_TEXT = `You reached today's limit of ${DAILY_SAVE_LIMIT.toLocaleString("en-US")} messages. It resets at 00:00 UTC.`;

export function senderLabel(sender: Named, device?: string | null): string {
  const parts: string[] = [];
  if (sender.callsign) parts.push(sender.callsign);
  parts.push(sender.username);
  if (device) parts.push(device);
  return parts.join(" - ");
}

// Typed text is kept only when it still matches the code, so a reader never sees text the code does not say.
export function messageWords(code: string, text: string | null): Words {
  if (text !== null) {
    const parsed = parseText(text);
    if (parsed.errors.length === 0 && wordsToCode(parsed.words) === code) return parsed.words;
  }
  return codeToWords(code) ?? [];
}

export function presenceText(user: UserDto, nowMs: number): string {
  if (user.status === "invited") return "invited";
  if (user.status === "removed") return "removed";
  if (user.online) return "online";
  return `last active ${formatAgo(user.lastActiveAt, nowMs)}`;
}

export function callsignError(failure: ApiFailure): string {
  if (failure.error === "conflict") return "That callsign is taken.";
  if (failure.error === "invalid") return "3 to 10 characters: A to Z, 0 to 9 and /.";
  return "Could not save. Try again.";
}
