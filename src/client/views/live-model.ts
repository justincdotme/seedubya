import { codeToWords } from "../../shared/code";
import type { MsgFrame, RoomEntry, UserDto } from "../../shared/protocol";
import type { SessionEnd } from "../expiry";
import type { ConnStatus, StopReason } from "../live/socket";
import { resendTx } from "../live/transmissions";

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

// SENDING lasts from the first symbol until the msg has arrived (or the sender left) and the backlog has been heard.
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

export type SenderCard = { key: string; conn: string; mine: boolean; heard: boolean; complete: boolean };

// A sender who left ends their transmission. With the socket down there is no room, so every sender counts as gone.
export function departedSenders(cards: Iterable<SenderCard>, room: readonly RoomEntry[]): string[] {
  const keys: string[] = [];
  for (const c of cards) {
    if (!c.mine && c.heard && !c.complete && !room.some((e) => e.c === c.conn)) keys.push(c.key);
  }
  return keys;
}

// A player outlives its connection only while it still has something to sound.
export function stalePlayers(players: Iterable<{ conn: string; busy: boolean }>, room: readonly RoomEntry[]): string[] {
  const conns: string[] = [];
  for (const p of players) {
    if (!p.busy && !room.some((e) => e.c === p.conn)) conns.push(p.conn);
  }
  return conns;
}

export type MsgRoute = "own" | "mine" | "remote";

// Sym frames show this device's open tx to everyone, so only the receiving socket's own connection id proves an echo.
export function msgRoute(frame: { c: string; tx: string }, self: string | null, myTx: string | null): MsgRoute {
  if (self === null || frame.c !== self) return "remote";
  return frame.tx === myTx ? "own" : "mine";
}

// A message heard live sits on a card keyed by its connection, so scrollback can only recognize it by saved id.
export function unseenScrollback<M extends { id: number }>(messages: readonly M[], savedIds: ReadonlySet<number>): M[] {
  return messages.filter((m) => !savedIds.has(m.id));
}

export type Outbox = {
  pending(): MsgFrame | null;
  frame(message: { code: string; text: string | null }, openTx: string | null): MsgFrame;
  saved(): void;
  giveBack(): void;
};

// A msg frame stays pending until the room echoes or refuses it, so a reconnect can send it again under the same tx.
// A streamed transmission keeps its open tx; a given-back preview draft keeps its tx only while its message is unchanged.
export function createOutbox(random: () => number): Outbox {
  let pending: MsgFrame | null = null;
  let kept: MsgFrame | null = null;
  return {
    pending: () => pending,
    frame(message, openTx) {
      const tx = openTx ?? resendTx(kept, { code: message.code, text: message.text }, random);
      pending = { t: "msg", tx, code: message.code, text: message.text };
      return pending;
    },
    saved() {
      pending = null;
      kept = null;
    },
    giveBack() {
      kept = pending ?? kept;
      pending = null;
    },
  };
}

export type RoomHistory ={ before: number | null; more: boolean; loaded: number; loading: boolean; failed: boolean };
export const ROOM_HISTORY_START: RoomHistory = { before: null, more: true, loaded: 0, loading: false, failed: false };
const NEAR_TOP_PX = 200;

// A failed load stays put until RETRY, because API calls are never retried on their own.
export function wantsOlderRoom(history: RoomHistory, scrollTop: number, cap: number): boolean {
  return scrollTop < NEAR_TOP_PX && history.before !== null && history.more && history.loaded < cap && !history.loading && !history.failed;
}

// The cap counts every saved message the feed loaded, so a page that crosses it keeps only its newest rows.
export function takeRoomPage<M extends { id: number }>(
  history: RoomHistory, page: { messages: readonly M[]; more: boolean }, cap: number,
): { messages: M[]; history: RoomHistory } {
  const messages = page.messages.slice(0, Math.max(0, cap - history.loaded));
  const oldest = messages.reduce<number | null>((low, m) => (low === null || m.id < low ? m.id : low), null);
  return {
    messages,
    history: { before: oldest ?? history.before, more: page.more, loaded: history.loaded + messages.length, loading: false, failed: false },
  };
}

export type LiveMsgTarget = "card" | "new" | "skip";

// Scrollback can show a saved message before its msg frame arrives, and a second card for it would repeat the message.
export function liveMsgTarget(hasCard: boolean, id: number, savedIds: ReadonlySet<number>): LiveMsgTarget {
  if (hasCard) return "card";
  return savedIds.has(id) ? "skip" : "new";
}

export function needsUserReload(room: readonly RoomEntry[], users: readonly UserDto[]): boolean {
  return room.some((e) => !users.some((u) => u.id === e.u));
}

export type ConnLabel = { lamp: "green" | "amber" | "red"; blink: boolean; text: string; reconnect: boolean };

// A refused upgrade looks like a network fault, so the failed stop names no cause.
const STOP_TEXT: Record<StopReason, string> = {
  removed: "STOPPED: REMOVED FROM THE GROUP",
  rate: "STOPPED: SENDING TOO FAST",
  full: "STOPPED: ROOM FULL. TRY AGAIN WHEN SOMEONE LEAVES",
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
      return { lamp: "red", blink: false, text: STOP_TEXT[reason], reconnect: reason === "failed" || reason === "full" };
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

export type UnmaskLedger = { take(cards: Iterable<UnmaskCandidate>, shown: boolean): number[]; failed(id: number): void };

// API calls are never retried on their own, so a failed unmask waits until the member turns TEXT on again.
export function createUnmaskLedger(): UnmaskLedger {
  const asked = new Set<number>();
  const failed = new Set<number>();
  let wasShown = false;
  return {
    take(cards, shown) {
      const again = shown && !wasShown;
      wasShown = shown;
      if (!shown) return [];
      if (again) {
        for (const id of failed) asked.delete(id);
        failed.clear();
      }
      const ids = unmaskTargets(cards, asked);
      for (const id of ids) asked.add(id);
      return ids;
    },
    failed(id) {
      failed.add(id);
    },
  };
}

export type RoomLink = { open(): void; close(): void };

// Subscribing before opening means an expiry already reported keeps the room from ever connecting.
export function openUnlessExpired(
  onExpired: (listener: (why: SessionEnd) => void) => () => void,
  room: RoomLink,
  stopped: (why: SessionEnd) => void,
): () => void {
  let expired = false;
  const off = onExpired((why) => {
    expired = true;
    room.close();
    stopped(why);
  });
  if (!expired) room.open();
  return off;
}
