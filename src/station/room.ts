import type { RoomEntry } from "../shared/protocol";
import { parseNickname } from "../shared/validation";

export const MAX_SOCKETS = 16;
export const MAX_SOCKETS_PER_MEMBER = 3;
export const FRAME_LIMIT = 100;
export const FRAME_WINDOW_MS = 1000;

const CONN_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const CONN_LENGTH = 6;

export type Attachment = { userId: number; device: string; conn: string; closed?: true };
export type RateWindow = { start: number; count: number };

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

export function countFrame(previous: RateWindow | undefined, now: number): { window: RateWindow; exceeded: boolean } {
  const current = previous !== undefined && now - previous.start < FRAME_WINDOW_MS ? previous : { start: now, count: 0 };
  const window = { start: current.start, count: current.count + 1 };
  return { window, exceeded: window.count > FRAME_LIMIT };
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
