import { codeToWords } from "../../shared/code";
import type { RoomEntry, UserDto } from "../../shared/protocol";
import type { ConnStatus, StopReason } from "../live/socket";

// A preview-on transmission arrives whole; it is fed to the sender's player as if it had been streamed.
export function codeToSymbols(code: string): string {
  const words = codeToWords(code);
  if (!words) return "";
  return words.map((w) => w.map((g) => `${g.code} `).join("")).join("/");
}

export type RevealChunk = { key: string; symbols: string };
export type RevealQueue = { push(key: string, symbols: string): void; take(symbols: string): RevealChunk[]; has(key: string): boolean; clear(): void };

// One player per connection plays every transmission of that connection in order, so reveals are matched back by count.
export function createRevealQueue(): RevealQueue {
  const entries: Array<{ key: string; left: number }> = [];
  return {
    push(key, symbols) {
      if (symbols.length) entries.push({ key, left: symbols.length });
    },
    take(symbols) {
      const out: RevealChunk[] = [];
      for (const ch of symbols) {
        const head = entries[0];
        if (!head) break;
        const last = out[out.length - 1];
        if (last && last.key === head.key) last.symbols += ch;
        else out.push({ key: head.key, symbols: ch });
        head.left -= 1;
        if (head.left === 0) entries.shift();
      }
      return out;
    },
    has(key) {
      return entries.some((e) => e.key === key);
    },
    clear() {
      entries.length = 0;
    },
  };
}

export type CardFlags = { mine: boolean; heard: boolean; complete: boolean; queued: boolean; saved: boolean };
export type CardStatus = { sending: boolean; notSaved: boolean; live: boolean; open: boolean; playable: boolean };

// Spec 16.4: SENDING from the first symbol until the msg has arrived (or the sender left) and the backlog has been heard.
export function cardStatus(f: CardFlags): CardStatus {
  const sending = !f.mine && f.heard && (!f.complete || f.queued);
  return { sending, notSaved: !f.saved, live: sending, open: !f.saved && !sending, playable: f.saved && !sending };
}

export type RoomRow = { conn: string; userId: number; device: string; self: boolean; sending: boolean };

export function roomRows(room: readonly RoomEntry[], self: string | null, sendingConns: ReadonlySet<string>): RoomRow[] {
  return room.map((e) => ({ conn: e.c, userId: e.u, device: e.d, self: e.c === self, sending: sendingConns.has(e.c) }));
}

export function awayMembers(users: readonly UserDto[], room: readonly RoomEntry[]): UserDto[] {
  return users.filter((u) => u.status === "active" && !room.some((e) => e.u === u.id));
}

export function needsUserReload(room: readonly RoomEntry[], users: readonly UserDto[]): boolean {
  return room.some((e) => !users.some((u) => u.id === e.u));
}

export type ConnLabel = { lamp: "green" | "amber" | "red"; blink: boolean; text: string; reconnect: boolean };

// A full room refuses the upgrade like a network fault, so the failed stop names no cause.
const STOP_TEXT: Record<StopReason, string> = {
  removed: "STOPPED: REMOVED FROM THE GROUP",
  rate: "STOPPED: SENDING TOO FAST",
  expired: "STOPPED: SESSION EXPIRED",
  not_member: "STOPPED: NOT A MEMBER",
  failed: "STOPPED: COULD NOT RECONNECT",
};

export function connLabel(status: ConnStatus, msLeft: number | null): ConnLabel {
  switch (status.state) {
    case "connected":
      return { lamp: "green", blink: false, text: "CONNECTED", reconnect: false };
    case "idle":
    case "connecting":
      return { lamp: "amber", blink: true, text: "CONNECTING", reconnect: false };
    case "reconnecting":
      return {
        lamp: "amber", blink: false, reconnect: false,
        text: msLeft !== null && msLeft > 0 ? `RECONNECTING IN ${Math.ceil(msLeft / 1000)} S` : "RECONNECTING",
      };
    case "stopped": {
      const reason = status.reason ?? "failed";
      return { lamp: "red", blink: false, text: STOP_TEXT[reason], reconnect: reason === "failed" };
    }
  }
}

export type UnmaskCandidate = { messageId: number | null; recipient: boolean; unmasked: boolean };

export function unmaskTargets(cards: Iterable<UnmaskCandidate>, requested: ReadonlySet<number>): number[] {
  const ids: number[] = [];
  for (const c of cards) {
    if (c.messageId !== null && c.recipient && !c.unmasked && !requested.has(c.messageId)) ids.push(c.messageId);
  }
  return ids;
}

export type RoomLink = { open(): void; close(): void };

// Subscribing before opening means an expiry already reported keeps the room from ever connecting (spec 7, 19).
export function openUnlessExpired(onExpired: (listener: () => void) => () => void, room: RoomLink, stopped: () => void): () => void {
  let expired = false;
  const off = onExpired(() => {
    expired = true;
    room.close();
    stopped();
  });
  if (!expired) room.open();
  return off;
}
