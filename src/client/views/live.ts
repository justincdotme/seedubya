import { readGlyph } from "../../shared/code";
import type { Glyph, Words } from "../../shared/morse";
import type { ClientFrame, RoomEntry, ServerFrame } from "../../shared/protocol";
import { createSymbolPlayer, type SymbolPlayer } from "../audio/symbol-player";
import { formatAgo, formatTime } from "../clock";
import type { AppContext, View } from "../context";
import { createListenPing } from "../live/listen-ping";
import { createRoomSocket, type ConnStatus } from "../live/socket";
import { newTx, txKey } from "../live/transmissions";
import type { Route } from "../route";
import type { InputMode } from "../settings";
import { Composer } from "../ui/composer";
import { GLYPH, clear, dot, glyphCell, h, highlighter, lamp, renderCells, renderTape, setPressed, tapeGroup, toast, toggle } from "../ui/dom";
import { play, stopPlayback } from "../ui/play";
import { messageWords, senderLabel } from "../ui/view-model";
import {
  awayMembers, cardStatus, codeToSymbols, connLabel, createRevealQueue, createUnmaskLedger, departedSenders, liveMsgTarget, msgRoute, needsUserReload,
  openUnlessExpired, ROOM_HISTORY_START, roomRows, savedTransmission, stalePlayers, takeRoomPage, unseenScrollback, wantsOlderRoom,
  type CardStatus, type RevealQueue, type RoomHistory, type SenderCard, type SentTransmission, type UnmaskCandidate,
} from "./live-model";

type CardInit = { key: string; conn: string; from: number; device: string; mine: boolean; recipient: boolean };

class TxCard {
  readonly el: HTMLElement;
  readonly init: CardInit;
  saved: { id: number; at: number } | null = null;
  heard = false;
  complete = false;
  offline = false;
  unmasked = false;
  private readonly ctx: AppContext;
  private readonly queued: () => boolean;
  private readonly head: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  private tape: HTMLElement;
  private cells: HTMLElement;
  private wordEl: HTMLElement;
  private words: Words = [[]];
  private cur = "";
  private curCell: HTMLElement | null = null;
  private curGroup: HTMLElement | null = null;
  private cellEls: HTMLElement[] = [];
  private groups: HTMLElement[] = [];
  private pendingWords: Words | null = null;
  private mark: (flat: number | null) => void;

  constructor(ctx: AppContext, init: CardInit, queued: () => boolean) {
    this.ctx = ctx;
    this.init = init;
    this.queued = queued;
    this.el = h("article", { class: init.mine ? "tx-card is-mine" : "tx-card" });
    this.head = h("div", { class: "tx-head" });
    this.tape = h("div", { class: "tape", "aria-hidden": "true" });
    this.wordEl = h("span", { class: "word" });
    this.cells = h("div", { class: "cells cells--stack" }, this.wordEl);
    this.playBtn = h("button", { type: "button", class: "btn-play", "aria-label": "Play", disabled: true }, GLYPH.play);
    this.playBtn.addEventListener("click", () => this.playBack());
    this.mark = highlighter(this.cellEls, this.groups, null);
    this.el.append(this.head, this.tape, this.cells);
    this.renderHead();
  }

  status(): CardStatus {
    return cardStatus({ mine: this.init.mine, heard: this.heard, complete: this.complete, queued: this.queued(), saved: this.saved !== null });
  }

  unmaskCandidate(): UnmaskCandidate {
    return { messageId: this.saved?.id ?? null, recipient: this.init.recipient, unmasked: this.unmasked };
  }

  senderCard(): SenderCard {
    return { key: this.init.key, conn: this.init.conn, mine: this.init.mine, heard: this.heard, complete: this.complete };
  }

  renderHead(): void {
    const st = this.status();
    const u = this.ctx.store.userById(this.init.from) ?? { username: `member ${this.init.from}`, callsign: null };
    const when = this.saved ? ` ${GLYPH.sep} ${formatTime(this.saved.at, { now: this.ctx.now(), utc: this.ctx.utc })}` : "";
    clear(this.head).append(dot(this.ctx.store.isOnline(this.init.from)), h("span", { class: "who" }, senderLabel(u, this.init.device) + when));
    if (st.sending) this.head.append(h("span", { class: "sending" }, lamp("red"), "SENDING"));
    if (this.offline) this.head.append(h("span", { class: "stamp stamp--amber" }, "OFFLINE"));
    if (st.notSaved) this.head.append(h("span", { class: "stamp stamp--amber" }, "NOT SAVED"));
    this.head.append(this.playBtn);
    this.playBtn.disabled = !st.playable;
    this.el.classList.toggle("is-live", st.live);
    this.el.classList.toggle("is-open", st.open);
  }

  reveal(symbols: string): void {
    for (const sym of symbols) this.appendOne(sym);
    this.tape.scrollLeft = this.tape.scrollWidth;
    this.renderHead();
  }

  markSaved(id: number, at: number, words: Words): void {
    this.saved = { id, at };
    this.complete = true;
    this.pendingWords = words;
    this.settle();
  }

  senderLeft(): void {
    this.complete = true;
    this.settle();
  }

  // Called when this card's backlog may have drained: the saved words replace the streamed cells only once nothing is left to sound.
  settle(): void {
    if (!this.queued()) {
      if (this.pendingWords) {
        this.rebuild(this.pendingWords);
        this.pendingWords = null;
      }
      this.mark(null);
    }
    this.renderHead();
  }

  private lastWord(): Glyph[] {
    let word = this.words[this.words.length - 1];
    if (!word) {
      word = [];
      this.words.push(word);
    }
    return word;
  }

  private appendOne(sym: string): void {
    if (sym === "." || sym === "-") {
      if (!this.curCell || !this.curGroup) {
        this.curCell = glyphCell("", "\u00A0");
        this.curGroup = tapeGroup("", false);
        this.wordEl.append(this.curCell);
        this.tape.append(this.curGroup);
        this.cellEls.push(this.curCell);
        this.groups.push(this.curGroup);
      }
      this.cur += sym;
      const codeEl = this.curCell.firstElementChild;
      if (codeEl) codeEl.textContent = this.cur;
      this.curGroup.append(h("i", { class: sym === "-" ? "dah" : "dit" }));
      this.mark(this.cellEls.length - 1);
    } else if (sym === " ") {
      if (!this.cur || !this.curCell) return;
      const textEl = this.curCell.lastElementChild;
      if (textEl) textEl.textContent = readGlyph(this.cur);
      this.lastWord().push({ code: this.cur, text: null });
      this.cur = "";
      this.curCell = null;
      this.curGroup = null;
    } else if (sym === "/") {
      if (this.cur) this.appendOne(" ");
      if (this.lastWord().length === 0) return;
      this.groups[this.groups.length - 1]?.classList.add("is-word-end");
      this.words.push([]);
      this.wordEl = h("span", { class: "word" });
      this.cells.append(this.wordEl);
    }
  }

  private rebuild(words: Words): void {
    const c = renderCells(words, "stack");
    const t = renderTape(words);
    this.cells.replaceWith(c.el);
    this.tape.replaceWith(t.el);
    this.cells = c.el;
    this.tape = t.el;
    this.cellEls = c.cells;
    this.groups = t.groups;
    this.words = words.map((w) => [...w]);
    this.cur = "";
    this.curCell = null;
    this.curGroup = null;
    this.mark = highlighter(this.cellEls, this.groups, this.tape);
  }

  private playBack(): void {
    if (this.playBtn.getAttribute("aria-pressed") === "true") {
      stopPlayback();
      return;
    }
    setPressed(this.playBtn, true);
    this.playBtn.textContent = GLYPH.stop;
    play(this.ctx.audio, this.words.filter((w) => w.length > 0), this.ctx.settings.get(), {
      onGlyph: this.mark,
      onStop: () => {
        setPressed(this.playBtn, false);
        this.playBtn.textContent = GLYPH.play;
      },
    });
  }
}

export function mountLive(root: HTMLElement, route: Route, ctx: AppContext): View {
  const { api, store, settings } = ctx;
  const me = store.me();
  const s0 = settings.get();
  let current = route;
  let room: RoomEntry[] = [];
  let self: string | null = null;
  let status: ConnStatus = { state: "connecting" };
  let retryDeadline: number | null = null;
  let countdown: ReturnType<typeof setInterval> | undefined;
  let destroyed = false;
  let streaming = !s0.livePreview;
  let myTx: string | null = null;
  let myCard: TxCard | null = null;
  let awaitingEcho = false;
  let lastSent: SentTransmission | null = null;
  let echoLost = false;
  let checkingLost = false;
  const cards = new Map<string, TxCard>();
  const players = new Map<string, { player: SymbolPlayer; queue: RevealQueue }>();
  const unmask = createUnmaskLedger();
  let history: RoomHistory = ROOM_HISTORY_START;
  const topConn = document.getElementById("topbar-conn");

  const wrap = h("div", { class: "live" });
  const main = h("section", { class: "live-main", "aria-label": "Live room" });
  const roster = h("aside", { class: "roster", "aria-label": "Room list" });
  wrap.append(main, roster);
  root.append(wrap);

  const connEl = h("span", { class: "conn" });
  const roomBtn = h("a", { class: "room-btn", href: route.name === "live-room" ? "#/live" : "#/live/room", "aria-expanded": route.name === "live-room" ? "true" : "false" });
  const plate = h("div", { class: "roster-plate", hidden: route.name !== "live-room" });
  const statusRow = h("div", { class: "live-status" }, connEl, h("span", { style: { flex: "1" } }), roomBtn, plate);

  const feedInner = h("div", { class: "feed-inner" });
  const feed = h("div", { class: "feed" }, feedInner);
  const rx = h("div", { class: "rx" });
  const incoming = toggle(`${GLYPH.note} INCOMING SOUND`, !s0.muteIncoming, (v) => { settings.set({ muteIncoming: !v }); });
  const rxTape = toggle("TAPE", s0.rxTape, (v) => { settings.set({ rxTape: v }); }, { fill: true });
  const rxCode = toggle("CODE", s0.rxCode, (v) => { settings.set({ rxCode: v }); }, { fill: true });
  const rxText = toggle("TEXT", s0.rxText, (v) => { settings.set({ rxText: v }); }, { fill: true });
  rx.append(h("div", { class: "rx-head" }, h("span", { class: "plate" }, "RECEIVE"),
    h("div", { class: "rx-toggles" }, rxTape, rxCode, rxText), h("span", { class: "grow" }), incoming), feed);

  function revealText(): void {
    const candidates = [...cards.values()].map((c) => c.unmaskCandidate());
    for (const id of unmask.take(candidates, settings.get().rxText)) {
      void api.unmask(id).then((res) => {
        if (!res.ok) unmask.failed(id);
      });
    }
  }

  function applyRx(): void {
    const s = settings.get();
    rx.classList.toggle("no-tape", !s.rxTape);
    feed.classList.toggle("hide-code", !s.rxCode);
    feed.classList.toggle("hide-text", !s.rxText);
    setPressed(rxTape, s.rxTape);
    setPressed(rxCode, s.rxCode);
    setPressed(rxText, s.rxText);
    setPressed(incoming, !s.muteIncoming);
    revealText();
  }

  function scrollFeed(force = false): void {
    const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 160;
    if (near || force) requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; });
  }

  function addCard(init: CardInit, queued: () => boolean): TxCard {
    const card = new TxCard(ctx, init, queued);
    cards.set(init.key, card);
    feedInner.append(card.el);
    scrollFeed(true);
    return card;
  }

  function playerFor(conn: string): { player: SymbolPlayer; queue: RevealQueue } {
    const existing = players.get(conn);
    if (existing) return existing;
    const queue = createRevealQueue();
    const player = createSymbolPlayer(ctx.audio, "incoming", {
      speeds: () => ({ charWpm: settings.get().charWpm, overallWpm: settings.get().overallWpm }),
      toneHz: () => settings.get().toneHz,
      onReveal: (symbols) => {
        let settled = false;
        for (const chunk of queue.take(symbols)) {
          const card = cards.get(chunk.key);
          if (!card) continue;
          card.reveal(chunk.symbols);
          if (!queue.has(chunk.key)) {
            card.settle();
            settled = true;
          }
        }
        scrollFeed();
        if (settled) renderRoster();
      },
      onIdle: () => {
        queue.clear();
        for (const card of cards.values()) if (card.init.conn === conn) card.settle();
        if (!destroyed) retirePlayers();
        renderRoster();
      },
    });
    const entry = { player, queue };
    players.set(conn, entry);
    return entry;
  }

  // Disposing a player reports it idle again, so each one leaves the map before it is disposed.
  function retirePlayers(): void {
    const states = [...players].map(([conn, entry]) => ({ conn, busy: entry.player.busy() }));
    for (const conn of stalePlayers(states, room)) {
      const entry = players.get(conn);
      if (!entry) continue;
      players.delete(conn);
      entry.player.dispose();
    }
  }

  function feedPlayer(conn: string, key: string, symbols: string): void {
    const { player, queue } = playerFor(conn);
    queue.push(key, symbols);
    player.feed(symbols);
  }

  const queuedFor = (conn: string, key: string) => (): boolean => players.get(conn)?.queue.has(key) ?? false;

  function remoteCard(f: { c: string; from: number; d: string; tx: string }): TxCard {
    const key = txKey(f.c, f.tx);
    return cards.get(key) ?? addCard({ key, conn: f.c, from: f.from, device: f.d, mine: false, recipient: f.from !== me.id }, queuedFor(f.c, key));
  }

  function savedIds(): Set<number> {
    const ids = new Set<number>();
    for (const card of cards.values()) if (card.saved) ids.add(card.saved.id);
    return ids;
  }

  function endDeparted(): void {
    for (const key of departedSenders([...cards.values()].map((c) => c.senderCard()), room)) cards.get(key)?.senderLeft();
    retirePlayers();
  }

  function setRoom(next: RoomEntry[]): void {
    room = next;
    store.setLiveRoomSize(room.length);
    endDeparted();
    if (needsUserReload(room, store.state.users)) void store.loadUsers().then(repaintUsers);
    renderRoster();
  }

  // A room list from a dropped socket is stale, so the room empties and the LIVE count falls back to the user list.
  function leaveRoom(): void {
    self = null;
    room = [];
    store.setLiveRoomSize(null);
    endDeparted();
  }

  // A preview-on transmission has no card yet, so a give-back also drops its tx and the next <SK> starts afresh.
  function giveBack(text: string): void {
    awaitingEcho = false;
    lastSent = null;
    echoLost = false;
    if (myCard === null) myTx = null;
    composer.sendFailed(text);
    updateTx();
  }

  function saveMine(existing: TxCard | null, init: CardInit, id: number, at: number, words: Words): void {
    if (liveMsgTarget(existing !== null, id, savedIds()) === "skip") return;
    const card = existing ?? addCard(init, () => false);
    card.offline = false;
    card.markSaved(id, at, words);
  }

  function ownSaved(): void {
    awaitingEcho = false;
    lastSent = null;
    echoLost = false;
    myTx = null;
    myCard = null;
    composer.sendSucceeded();
  }

  // The room may have saved the transmission before the socket dropped, and a give-back would let a second <SK> store it twice.
  async function confirmLostEcho(): Promise<void> {
    const sent = lastSent;
    if (checkingLost || sent === null) return;
    checkingLost = true;
    const res = await api.room();
    checkingLost = false;
    if (destroyed || !echoLost || lastSent !== sent) return;
    const saved = res.ok ? savedTransmission(res.body.messages, sent, me.id, savedIds()) : null;
    if (saved === null) {
      giveBack(res.ok
        ? "The room did not save this transmission before the connection dropped. Press <SK> again."
        : "The connection dropped before the room confirmed this transmission. Press <SK> again once connected.");
      return;
    }
    const key = txKey("saved", String(saved.id));
    saveMine(myCard, { key, conn: "saved", from: me.id, device: saved.device ?? "", mine: true, recipient: false },
      saved.id, saved.createdAt, messageWords(saved.code, saved.text));
    ownSaved();
    updateTx();
    renderRoster();
  }

  function onFrame(f: ServerFrame): void {
    ctx.activity.contact();
    if (f.t === "hello") {
      self = f.self;
      setRoom(f.room);
    } else if (f.t === "room") {
      setRoom(f.room);
    } else if (f.t === "sym") {
      const card = remoteCard(f);
      card.heard = true;
      feedPlayer(f.c, txKey(f.c, f.tx), f.s);
      card.renderHead();
      renderRoster();
    } else if (f.t === "msg") {
      const words = messageWords(f.code, f.text);
      const route = msgRoute(f, self, myTx);
      const key = txKey(f.c, f.tx);
      if (route !== "remote") {
        const own = route === "own";
        const existing = (own ? myCard : null) ?? cards.get(key) ?? null;
        saveMine(existing, { key, conn: f.c, from: f.from, device: f.d, mine: true, recipient: false }, f.id, f.at, words);
        if (own) ownSaved();
      } else if (liveMsgTarget(cards.has(key), f.id, savedIds()) !== "skip") {
        const card = remoteCard(f);
        if (!card.heard) {
          card.heard = true;
          feedPlayer(f.c, key, codeToSymbols(f.code));
        }
        card.markSaved(f.id, f.at, words);
      }
      revealText();
      updateTx();
      renderRoster();
    } else if (f.t === "err" && f.tx === myTx && awaitingEcho) {
      giveBack(`The room refused this transmission (${f.field ?? f.error}). Fix it, then press <SK> again.`);
    }
  }

  const previewLocked = (): boolean => composer.hasContent() || myTx !== null || awaitingEcho;
  ctx.previewLock.set(previewLocked);
  const previewTog = toggle("PREVIEW", s0.livePreview, (v) => {
    if (previewLocked()) {
      toast("Finish this transmission with <SK> first");
      return false;
    }
    settings.set({ livePreview: v });
  });
  const openLine = h("div", { class: "tx-open", hidden: true }, lamp("amber", "lamp--blink"), `OPEN ${GLYPH.sep} NOT SAVED UNTIL <SK>`);
  const txPanel = h("div", { class: "tx" });
  let lastMode: InputMode | null = null;

  function sendSymbols(symbols: string): void {
    if (myTx === null || myCard === null) {
      myTx = newTx(Math.random);
      const conn = self ?? "self";
      myCard = addCard({ key: txKey(conn, myTx), conn, from: me.id, device: settings.get().deviceNickname, mine: true, recipient: false }, () => false);
      myCard.heard = true;
    }
    myCard.reveal(symbols);
    const frame: ClientFrame = { t: "sym", tx: myTx, s: symbols };
    const relayed = socket.send(frame);
    if (myCard.offline === relayed) {
      myCard.offline = !relayed;
      myCard.renderHead();
    }
    scrollFeed();
    updateTx();
  }

  function endTransmission(message: { code: string; text: string | null }): void {
    const tx = myTx ?? newTx(Math.random);
    if (!socket.send({ t: "msg", tx, code: message.code, text: message.text })) {
      // Deferred so the key press that ended the draft registers first and the give-back's decoder reset clears it.
      queueMicrotask(() => {
        if (!destroyed) giveBack("Not connected. Your transmission is kept; press <SK> again once connected.");
      });
      return;
    }
    myTx = tx;
    awaitingEcho = true;
    lastSent = { code: message.code, text: message.text, sentAt: ctx.now() };
    updateTx();
  }

  function makeComposer(): Composer {
    return new Composer({
      ctx, place: "live", streaming, fillToggle: true, raised: true,
      onSymbols: (symbols) => sendSymbols(symbols),
      onEnd: (message) => endTransmission(message),
      onChange: () => updateTx(),
    });
  }
  let composer = makeComposer();

  function layoutTx(): void {
    const c = composer.els;
    const mode = composer.mode();
    if (mode === lastMode && txPanel.contains(c.sk)) return;
    lastMode = mode;
    const row = h("div", { class: "row" }, c.modeSeg, mode === "cw" ? c.showText : c.showCode, c.last);
    const boxes = mode === "text" ? [c.text, c.code] : [c.code, c.text];
    txPanel.replaceChildren(
      h("div", { class: "row" }, h("span", { class: "plate" }, "TRANSMIT"), h("span", { class: "grow" }), c.counter, previewTog),
      openLine, row, ...boxes, c.err, h("div", { class: "key-row" }, c.key, c.sk));
  }

  function updateTx(): void {
    openLine.hidden = myTx === null || awaitingEcho;
    layoutTx();
  }

  function replaceComposer(): void {
    const old = composer;
    composer = makeComposer();
    lastMode = null;
    old.destroy();
    updateTx();
  }

  const unsubscribe = settings.subscribe((s) => {
    applyRx();
    setPressed(previewTog, s.livePreview);
    if (!s.livePreview !== streaming) {
      streaming = !s.livePreview;
      replaceComposer();
    }
  });

  main.append(statusRow, rx, txPanel);
  applyRx();
  updateTx();

  function connParts(): Node[] {
    const left = retryDeadline === null ? null : Math.max(0, retryDeadline - performance.now());
    const label = connLabel(status, left);
    const parts: Node[] = [lamp(label.lamp, label.blink ? "lamp--blink" : ""), document.createTextNode(label.text)];
    if (label.reconnect) parts.push(h("button", { type: "button", class: "btn btn--ivory btn--small", onclick: () => socket.reconnect() }, "RECONNECT"));
    return parts;
  }

  function renderConn(): void {
    connEl.replaceChildren(...connParts());
    if (topConn) {
      topConn.replaceChildren(...connParts());
      topConn.classList.add("is-shown");
    }
    renderRoster();
  }

  // The socket reports a wait once, so the view repaints the countdown itself until it runs out.
  function onStatus(next: ConnStatus): void {
    if (destroyed) return;
    status = next;
    clearInterval(countdown);
    countdown = undefined;
    retryDeadline = null;
    if (next.state === "reconnecting" && next.retryInMs !== undefined) {
      retryDeadline = performance.now() + next.retryInMs;
      countdown = setInterval(() => {
        if (retryDeadline !== null && performance.now() >= retryDeadline) {
          clearInterval(countdown);
          countdown = undefined;
        }
        renderConn();
      }, 500);
    }
    const connected = next.state === "connected";
    if (!connected && awaitingEcho) echoLost = true;
    // A stopped socket never reconnects, so the check runs at once and a failure hands the draft back.
    if (echoLost && (connected || next.state === "stopped")) void confirmLostEcho();
    if (myCard && myCard.offline === connected) {
      myCard.offline = !connected;
      myCard.renderHead();
    }
    listenPing.update({ connected, hidden: document.hidden });
    if (!connected && (self !== null || room.length > 0)) leaveRoom();
    updateTx();
    renderConn();
  }

  function rosterEntries(target: HTMLElement): void {
    const sendingConns = new Set([...cards.values()].filter((c) => c.status().sending).map((c) => c.init.conn));
    for (const row of roomRows(room, self, sendingConns)) {
      const u = store.userById(row.userId) ?? { username: `member ${row.userId}`, callsign: null };
      const suffix = `${row.self ? " (this device)" : ""}${row.sending ? ` ${GLYPH.sep} sending` : ""}`;
      target.append(h("div", { class: "roster-entry" }, lamp(row.sending ? "red" : "green"), h("span", null, senderLabel(u, row.device) + suffix)));
    }
    target.append(h("h3", { style: { marginTop: "8px" } }, "NOT IN ROOM"));
    for (const u of awayMembers(store.state.users, room)) {
      target.append(h("div", { class: u.online ? "roster-entry" : "roster-entry is-away" }, lamp(u.online ? "green" : ""),
        h("span", null, `${senderLabel(u)} ${GLYPH.sep} ${u.online ? "online" : formatAgo(u.lastActiveAt, ctx.now())}`)));
    }
  }

  // A card built before the user list loaded names its sender "member N" until the list arrives.
  function repaintUsers(): void {
    if (destroyed) return;
    for (const card of cards.values()) card.renderHead();
    renderRoster();
  }

  function renderRoster(): void {
    if (destroyed) return;
    roomBtn.textContent = `IN ROOM ${room.length} ${current.name === "live-room" ? GLYPH.collapse : GLYPH.expand}`;
    clear(roster).append(h("h3", null, "IN ROOM"), h("span", { class: "conn" }, ...connParts()));
    rosterEntries(roster);
    clear(plate).append(h("h3", null, `IN ROOM ${GLYPH.sep} ONE PER DEVICE`));
    rosterEntries(plate);
  }

  // The first page pins the feed to the newest message; each older page goes on top without moving what the member is reading.
  async function loadScrollback(): Promise<void> {
    if (history.loading) return;
    const first = history.before === null;
    history = { ...history, loading: true, failed: false };
    const res = await api.room(history.before ?? undefined);
    if (destroyed) return;
    if (!res.ok) {
      history = { ...history, loading: false, failed: true };
      const line = h("div", { class: "err-line" }, "Could not load earlier room messages. ");
      line.append(h("button", { type: "button", class: "btn btn--ivory btn--small", onclick: () => { line.remove(); void loadScrollback(); } }, "RETRY"));
      feedInner.prepend(line);
      return;
    }
    const taken = takeRoomPage(history, res.body, store.state.roomHistoryMax);
    history = taken.history;
    const older = document.createDocumentFragment();
    for (const m of unseenScrollback(taken.messages, savedIds()).reverse()) {
      const key = txKey("saved", String(m.id));
      const card = new TxCard(ctx, { key, conn: "saved", from: m.from.id, device: m.device ?? "", mine: m.from.id === me.id, recipient: m.myState !== null }, () => false);
      card.heard = true;
      card.unmasked = m.myState?.firstUnmaskedAt != null;
      card.markSaved(m.id, m.createdAt, messageWords(m.code, m.text));
      cards.set(key, card);
      older.append(card.el);
    }
    const fromBottom = feed.scrollHeight - feed.scrollTop;
    feedInner.prepend(older);
    revealText();
    if (first) {
      scrollFeed(true);
      requestAnimationFrame(loadOlderNearTop);
    } else {
      feed.scrollTop = feed.scrollHeight - fromBottom;
      loadOlderNearTop();
    }
  }

  function loadOlderNearTop(): void {
    if (!destroyed && wantsOlderRoom(history, feed.scrollTop, store.state.roomHistoryMax)) void loadScrollback();
  }
  feed.addEventListener("scroll", loadOlderNearTop, { passive: true });

  const listenPing = createListenPing({
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    ping: () => ctx.activity.ping(),
  });

  const socket = createRoomSocket({
    transport: ctx.transport,
    api,
    device: () => settings.get().deviceNickname,
    random: ctx.backoffRandom,
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    hidden: () => document.hidden,
    online: () => navigator.onLine,
    onFrame,
    onStatus,
  });

  const onVisibility = (): void => {
    socket.visibilityChanged();
    listenPing.update({ connected: status.state === "connected", hidden: document.hidden });
    if (!document.hidden) void store.loadUsers().then(repaintUsers);
  };
  const onOnline = (): void => socket.onlineChanged();
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOnline);

  renderConn();
  const offExpired = openUnlessExpired(ctx.onExpired, socket, (why) => {
    listenPing.stop();
    onStatus({ state: "stopped", reason: why });
  });
  void store.loadUsers().then(repaintUsers);
  void loadScrollback();

  return {
    update(next) {
      current = next;
      const open = next.name === "live-room";
      plate.hidden = !open;
      roomBtn.setAttribute("href", open ? "#/live" : "#/live/room");
      roomBtn.setAttribute("aria-expanded", open ? "true" : "false");
      renderRoster();
    },
    destroy() {
      destroyed = true;
      offExpired();
      socket.close();
      listenPing.stop();
      clearInterval(countdown);
      composer.destroy();
      for (const { player } of players.values()) player.dispose();
      stopPlayback();
      unsubscribe();
      ctx.previewLock.set(null);
      store.setLiveRoomSize(null);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOnline);
      if (topConn) {
        topConn.replaceChildren();
        topConn.classList.remove("is-shown");
      }
      wrap.remove();
    },
  };
}
