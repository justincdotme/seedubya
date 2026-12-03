import { MAX_GLYPHS } from "../shared/morse";
import type { RoomEntry } from "../shared/protocol";
import { parseNickname } from "../shared/validation";

export const MAX_SOCKETS = 16;
export const MAX_SOCKETS_PER_MEMBER = 3;
// A pasted draft streams a frame per glyph and per word break at once, so the burst admits a whole one.
export const FRAME_BURST = 2 * MAX_GLYPHS;
// Keying and typing stay under 30 frames a second, so only a runaway client drains the burst.
export const FRAMES_PER_SECOND = 30;
export const SAVE_INTERVAL_MS = 5000;
// A person pressing <SK> again too soon draws one refusal; three in a row come from a client stuck resending.
export const REFUSALS_BEFORE_CLOSE = 3;

const CONN_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const CONN_LENGTH = 6;

export type Attachment = { userId: number; device: string; conn: string; closed?: true };
export type FrameBucket = { at: number; tokens: number };

export function readAttachment(ws: WebSocket): Attachment {
  return ws.deserializeAttachment() as Attachment;
}

export function roomEntries(attachments: readonly Attachment[]): RoomEntry[] {
  return attachments.map(({ conn, userId, device }) => ({ c: conn, u: userId, d: device }));
}

export function roomCounts(attachments: readonly Attachment[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const { userId } of attachments) counts.set(userId, (counts.get(userId) ?? 0) + 1);
  return counts;
}

export function admits(attachments: readonly Attachment[], userId: number): boolean {
  if (attachments.length >= MAX_SOCKETS) return false;
  return attachments.filter((attachment) => attachment.userId === userId).length < MAX_SOCKETS_PER_MEMBER;
}

export function countFrame(previous: FrameBucket | undefined, now: number): { bucket: FrameBucket; exceeded: boolean } {
  const refilled = previous === undefined
    ? FRAME_BURST
    : Math.min(FRAME_BURST, previous.tokens + ((now - previous.at) * FRAMES_PER_SECOND) / 1000);
  const exceeded = refilled < 1;
  return { bucket: { at: now, tokens: exceeded ? refilled : refilled - 1 }, exceeded };
}

export function admitsSave(lastSave: number | undefined, now: number): boolean {
  return lastSave === undefined || now - lastSave >= SAVE_INTERVAL_MS;
}

export function deviceFromUrl(url: URL): string {
  const nickname = parseNickname(url.searchParams.get("device"));
  return nickname.ok && nickname.value !== null ? nickname.value : "";
}

export function newConnId(taken: ReadonlySet<string>): string {
  for (;;) {
    // Modulo bias is irrelevant for an id that only has to differ from at most 15 others.
    const bytes = crypto.getRandomValues(new Uint8Array(CONN_LENGTH));
    const id = Array.from(bytes, (byte) => CONN_ALPHABET.charAt(byte % CONN_ALPHABET.length)).join("");
    if (!taken.has(id)) return id;
  }
}
