import type { InputMode } from "../settings";
import type { Words } from "../../shared/morse";
import type { MessageDto, MessageSummaryDto, SendDirectBody, UserDto } from "../../shared/protocol";
import { formatTime } from "../clock";
import type { AppContext, View } from "../context";
import { resendTx } from "../live/transmissions";
import type { ApiFailure } from "../net/api";
import type { Route } from "../route";
import type { ListBox } from "../store";
import { Composer } from "../ui/composer";
import { GLYPH, clear, dot, h, highlighter, lamp, renderCells, renderTape, seg, setPressed, toast, toggle } from "../ui/dom";
import { play, stopPlayback } from "../ui/play";
import { callsignError, messageWords, presenceText, senderLabel } from "../ui/view-model";
import {
  NO_RECIPIENT, PEOPLE_FAILURE, chosenRecipient, composeLoadFailure, defaultRecipient, inboxMeta, openFailureText, replyTarget,
  sendFailureText, sentRecipients, shouldUnmask,
} from "./messages-model";

export function mountMessages(root: HTMLElement, route: Route, ctx: AppContext): View {
  const { api, store } = ctx;
  const at = () => ({ now: ctx.now(), utc: ctx.utc });
  const tab = route.name === "sent" ? "sent" : route.name === "people" ? "people" : "inbox";
  const paneRoute = route.name === "message" || route.name === "write" || route.name === "reply";
  const listTab = paneRoute ? route.from ?? "inbox" : tab;
  const wrap = h("div", { class: paneRoute ? "msgs is-pane" : "msgs" });
  const listCol = h("section", { class: "msgs-list", "aria-label": "Messages list" });
  const pane = h("section", { class: "msgs-pane", "aria-label": "Message" });
  const peopleCol = h("aside", { class: "msgs-people", "aria-label": "People" });
  wrap.append(listCol, pane, peopleCol);
  root.append(wrap);
  let composer: Composer | null = null;
  let destroyed = false;
  const failures: { inbox: ApiFailure | null; sent: ApiFailure | null; users: ApiFailure | null } = { inbox: null, sent: null, users: null };
  const older: Record<ListBox, { loading: boolean; failure: ApiFailure | null }> = {
    inbox: { loading: false, failure: null },
    sent: { loading: false, failure: null },
  };
  const retry = (fn: () => void): HTMLButtonElement =>
    h("button", { type: "button", class: "btn btn--ivory btn--small", onclick: fn }, "RETRY");

  function playButton(words: () => Words, small: boolean): HTMLButtonElement {
    const idle = small ? GLYPH.play : `${GLYPH.play} PLAY`;
    const b = h("button", { type: "button", class: small ? "btn-play" : "btn btn--dark btn--small", "aria-label": "Play" }, idle);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (b.getAttribute("aria-pressed") === "true") {
        stopPlayback();
        return;
      }
      setPressed(b, true);
      b.textContent = small ? GLYPH.stop : `${GLYPH.stop} STOP`;
      play(ctx.audio, words(), ctx.settings.get(), {
        onGlyph: () => {},
        onStop: () => {
          setPressed(b, false);
          b.textContent = idle;
        },
      });
    });
    return b;
  }

  function renderTabs(): HTMLElement {
    const unread = store.unreadCount();
    return h("nav", { class: "tabs" },
      h("a", { href: "#/inbox", "aria-current": listTab === "inbox" ? "page" : null }, "INBOX", unread ? h("span", { class: "count" }, unread) : null),
      h("a", { href: "#/sent", "aria-current": listTab === "sent" ? "page" : null }, "SENT"),
      h("a", { href: "#/people", class: "tab-people", "aria-current": listTab === "people" ? "page" : null }, "PEOPLE"));
  }

  const isCurrent = (id: number): boolean => route.name === "message" && route.id === id;

  function inboxSlip(m: MessageSummaryDto): HTMLElement {
    return h("a", { href: `#/message/${m.id}`, class: m.read ? "slip slip--read" : "slip slip--unread", "aria-current": isCurrent(m.id) ? "true" : null },
      h("span", { class: "slip-who" }, dot(store.isOnline(m.from.id)), h("span", { class: "name" }, senderLabel(m.from, m.device)),
        m.kind === "room" ? h("span", { class: "stamp" }, "ROOM") : null),
      h("span", { class: "slip-meta" }, m.read ? null : lamp("amber"), inboxMeta(m, at())));
  }

  function sentSlip(m: MessageDto): HTMLElement {
    const open = (): void => {
      location.hash = `#/message/${m.id}?from=sent`;
    };
    const meta = `${m.device ? `from ${m.device} ${GLYPH.sep} ` : ""}${formatTime(m.createdAt, at())}`;
    return h("div", {
      class: "slip", "aria-current": isCurrent(m.id) ? "true" : null, role: "link", tabindex: "0", onclick: open,
      onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter") open(); },
    },
      m.kind === "room" ? h("span", null, h("span", { class: "stamp" }, "ROOM")) : null,
      sentRecipients(m).map((r) => h("span", { class: "slip-who" }, dot(store.isOnline(r.id)), h("span", { class: "name" }, senderLabel(r)))),
      h("span", { class: "slip-meta" }, meta),
      h("span", null, playButton(() => messageWords(m.code, m.text), false)));
  }

  async function loadOlder(box: ListBox): Promise<void> {
    if (older[box].loading) return;
    older[box] = { loading: true, failure: null };
    renderList();
    const failure = await store.loadOlder(box);
    older[box] = { loading: false, failure };
    if (!destroyed) renderList();
  }

  function olderControl(box: ListBox): HTMLElement[] {
    if (!store.state.more[box]) return [];
    const { loading, failure } = older[box];
    if (failure) return [h("div", { class: "list-empty" }, "Could not load older messages."), retry(() => void loadOlder(box))];
    return [h("button", { type: "button", class: "btn btn--ivory btn--small", disabled: loading, onclick: () => void loadOlder(box) },
      loading ? `LOADING${GLYPH.ellipsis}` : "OLDER")];
  }

  let placed = false;
  function renderList(): void {
    // Rebuilding the list would otherwise jump back to the top, away from the rows an OLDER press just added.
    const scrolled = listCol.querySelector(".list")?.scrollTop ?? 0;
    clear(listCol).append(renderTabs());
    const list = h("div", { class: "list" });
    if (listTab === "people") {
      list.append(peoplePanel());
      listCol.append(list);
      return;
    }
    const sent = listTab === "sent";
    const loaded = sent ? store.state.loaded.sent : store.state.loaded.inbox;
    const failure = sent ? failures.sent : failures.inbox;
    if (!loaded && failure) list.append(h("div", { class: "list-empty" }, "Could not load messages."), retry(() => void refresh()));
    else if (!loaded) list.append(h("div", { class: "list-empty" }, `Loading${GLYPH.ellipsis}`));
    else if (sent && store.state.sent.length === 0) list.append(h("div", { class: "list-empty" }, "Nothing sent yet."));
    else if (!sent && store.state.inbox.length === 0) list.append(h("div", { class: "list-empty" }, "No messages yet."));
    else if (sent) store.state.sent.forEach((m) => list.append(sentSlip(m)));
    else store.state.inbox.forEach((m) => list.append(inboxSlip(m)));
    if (loaded) list.append(...olderControl(listTab));
    listCol.append(list, h("a", { href: "#/write", class: route.name === "write" ? "btn btn--dark fab is-active" : "btn btn--dark fab" }, `${GLYPH.write} WRITE`));
    list.scrollTop = scrolled;
    // Opening a message from an older page mounts a fresh view, which would start the list at the top.
    const current = list.querySelector<HTMLElement>('[aria-current="true"]');
    if (!placed && current) {
      placed = true;
      current.scrollIntoView({ block: "center" });
    }
  }

  function removeControl(u: UserDto): HTMLElement {
    const box = h("span", { class: "row" });
    const ask = h("button", { type: "button", class: "btn btn--ivory btn--small" }, "REMOVE");
    ask.addEventListener("click", () => {
      const sure = h("button", { type: "button", class: "btn btn--dark btn--small" }, "CONFIRM REMOVE");
      const cancel = h("button", { type: "button", class: "btn btn--ivory btn--small", onclick: () => box.replaceChildren(ask) }, "CANCEL");
      sure.addEventListener("click", async () => {
        sure.disabled = true;
        const res = await api.remove(u.id);
        if (!res.ok) {
          toast("Could not remove. Try again.");
          box.replaceChildren(ask);
          return;
        }
        await store.loadUsers();
        toast(`REMOVED ${u.username}`);
        if (!destroyed) renderAll();
      });
      box.replaceChildren(sure, cancel);
    });
    box.append(ask);
    return box;
  }

  function inviteSection(): HTMLElement[] {
    const email = h("input", { class: "paper", type: "email", placeholder: "friend@example.com", "aria-label": "Email to invite" });
    const err = h("div", { class: "form-err", role: "alert" });
    const invited = h("div");
    const go = h("button", { type: "button", class: "btn btn--ivory btn--small" }, "INVITE");
    go.addEventListener("click", async () => {
      err.textContent = "";
      clear(invited);
      const res = await api.invite(email.value);
      if (!res.ok) {
        err.textContent = res.error === "conflict" ? "That address is already a member or invited."
          : res.error === "invalid" ? "Enter a valid email address." : "Could not invite. Try again.";
        return;
      }
      await store.loadUsers();
      const { user, inviteLink } = res.body;
      const mail = `mailto:${encodeURIComponent(user.username)}?subject=${encodeURIComponent("Join me on seedubya")}&body=${encodeURIComponent(`Sign in with this address here: ${inviteLink}`)}`;
      const copy = h("button", { type: "button", class: "btn btn--dark btn--small" }, "COPY LINK");
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(inviteLink);
          toast("LINK COPIED");
        } catch {
          toast("Copy failed: select the link and copy it");
        }
      });
      invited.append(h("div", { class: "invite-result" },
        h("span", { class: "eng" }, `INVITED ${user.username.toUpperCase()}`), h("code", null, inviteLink),
        h("div", { class: "row" }, copy, h("a", { class: "btn btn--ivory btn--small", href: mail }, "OPEN MAIL"))));
      email.value = "";
    });
    return [h("div", { class: "section-h" }, h("span", null, "INVITE")), h("div", { class: "row" }, h("div", { class: "grow" }, email), go), err, invited];
  }

  function peoplePanel(): HTMLElement {
    const me = store.me();
    const box = h("div", { class: "people" });
    const csInput = h("input", { class: "paper", value: me.callsign ?? "", maxlength: "10", autocapitalize: "characters", "aria-label": "Your callsign", placeholder: "e.g. N0CALL" });
    const csErr = h("div", { class: "form-err", role: "alert" });
    const saveCs = h("button", { type: "button", class: "btn btn--ivory btn--small" }, "SAVE");
    saveCs.addEventListener("click", async () => {
      csErr.textContent = "";
      const res = await api.setCallsign(csInput.value);
      if (!res.ok) {
        csErr.textContent = callsignError(res);
        return;
      }
      store.setMe(res.body.user);
      await store.loadUsers();
      toast(`CALLSIGN SET: ${res.body.user.callsign ?? ""}`);
      if (!destroyed) renderAll();
    });
    box.append(h("div", { class: "section-h" }, h("span", null, "YOUR CALLSIGN")), h("div", { class: "row" }, h("div", { class: "grow" }, csInput), saveCs), csErr);
    box.append(h("div", { class: "section-h" }, h("span", null, "PEOPLE")));
    if (!store.state.loaded.users && failures.users) box.append(h("div", { class: "list-empty" }, PEOPLE_FAILURE), retry(() => void refresh()));
    else if (!store.state.loaded.users) box.append(h("div", { class: "list-empty" }, `Loading${GLYPH.ellipsis}`));
    for (const u of store.state.users.filter((x) => x.id !== me.id)) {
      const row = h("div", { class: "person" }, lamp(u.status === "active" && u.online ? "green" : ""),
        h("span", { class: "who" }, senderLabel(u), h("span", { class: "state" }, presenceText(u, ctx.now()))));
      if (me.isAdmin && !u.isAdmin && u.status !== "removed") row.append(removeControl(u));
      box.append(row);
    }
    if (me.isAdmin) box.append(...inviteSection());
    return box;
  }

  function renderPeopleCol(): void {
    clear(peopleCol).append(peoplePanel());
  }

  // Revealing text anywhere records the first unmask, including the reply strip.
  function maskSwitch(cellsEl: HTMLElement, m: MessageDto): HTMLDivElement {
    let requested = false;
    return seg<"cw" | "text">([["cw", "CW"], ["text", "TEXT"]], "cw", (v) => {
      cellsEl.classList.toggle("cells--mask", v === "cw");
      cellsEl.classList.toggle("cells--unmask", v === "text");
      // A failed call leaves the flag clear, so the next reveal records the first unmask instead.
      if (v === "text" && shouldUnmask(m, requested)) {
        void api.unmask(m.id).then((res) => {
          if (res.ok) requested = true;
        });
      }
    });
  }

  async function renderMessage(id: number): Promise<void> {
    clear(pane);
    const inner = h("div", { class: "pane-inner" });
    pane.append(inner);
    const back = listTab === "sent" ? "#/sent" : "#/inbox";
    inner.append(h("div", { class: "pane-title" },
      h("a", { href: back, class: "link-btn pane-back" }, `${GLYPH.back} ${listTab === "sent" ? "SENT" : "INBOX"}`), h("h2", null, "MESSAGE")));
    const res = await api.open(id);
    if (destroyed) return;
    if (!res.ok) {
      inner.append(h("div", { class: "err-line" }, openFailureText(res)), retry(() => void renderMessage(id)));
      return;
    }
    const m = res.body.message;
    const s = ctx.settings.get();
    const me = store.me();
    const fromMe = m.from.id === me.id;
    const words = messageWords(m.code, m.text);
    const cells = renderCells(words, "mask");
    const tape = renderTape(words);
    tape.el.hidden = !s.msgTape;
    const hl = highlighter(cells.cells, tape.groups, tape.el);
    const shown = fromMe && m.to ? m.to : m.from;
    const card = h("article", { class: "msg-card" },
      h("div", { class: "msg-from" }, m.kind === "room" ? h("span", { class: "stamp" }, "ROOM") : null, fromMe ? "to" : "from", " ",
        dot(store.isOnline(shown.id)), h("b", null, fromMe && m.to ? senderLabel(m.to) : senderLabel(m.from, m.device)),
        ` ${GLYPH.sep} ${formatTime(m.createdAt, at())}`),
      tape.el, cells.el);
    const tapeTog = toggle("TAPE", s.msgTape, (v) => {
      ctx.settings.set({ msgTape: v });
      tape.el.hidden = !v;
    });
    const playBtn = h("button", { type: "button", class: "btn btn--dark" }, `${GLYPH.play} PLAY`);
    const stopBtn = h("button", { type: "button", class: "btn btn--ivory" }, `${GLYPH.stop} STOP`);
    playBtn.addEventListener("click", () => play(ctx.audio, words, ctx.settings.get(), { onGlyph: hl, onStop: () => hl(null) }));
    stopBtn.addEventListener("click", stopPlayback);
    inner.append(card, h("div", { class: "msg-controls" }, maskSwitch(cells.el, m), tapeTog), h("div", { class: "btn-row" }, playBtn, stopBtn),
      h("span", { class: "hint-line" }, `plays at your speed: ${s.charWpm} / ${s.overallWpm} wpm`));
    if (replyTarget(m, me.id) !== null) {
      inner.append(h("div", { style: { flex: "1" } }), h("a", { class: "btn btn--ivory", href: `#/reply/${m.id}` }, "REPLY"));
    }
    // Only a recipient's open changes read state.
    if (m.myState) {
      store.markRead(m.id);
      void store.loadInbox().then(() => {
        if (!destroyed) renderList();
      });
    }
  }

  function replyStrip(original: MessageDto): HTMLElement[] {
    const words = messageWords(original.code, original.text);
    const strip = h("div", { class: "reply-strip" },
      h("span", null, `Re: ${senderLabel(original.from, original.device)} ${GLYPH.sep} ${formatTime(original.createdAt, at())}`),
      playButton(() => words, true));
    const cells = renderCells(words, "mask");
    const tape = renderTape(words);
    const expanded = h("div", { hidden: true },
      h("article", { class: "msg-card" }, tape.el, cells.el), h("div", { class: "msg-controls" }, maskSwitch(cells.el, original)));
    const exp = h("button", { type: "button", class: "expand-btn", "aria-expanded": "false" }, `${GLYPH.expand} EXPAND`);
    exp.addEventListener("click", () => {
      const open = expanded.hidden;
      expanded.hidden = !open;
      exp.textContent = open ? `${GLYPH.collapse} COLLAPSE` : `${GLYPH.expand} EXPAND`;
      exp.setAttribute("aria-expanded", String(open));
    });
    strip.append(exp);
    return [strip, expanded];
  }

  async function renderCompose(replyId: number | null): Promise<void> {
    clear(pane);
    const inner = h("div", { class: "pane-inner compose" });
    pane.append(inner);
    let original: MessageDto | null = null;
    let originalFailure: ApiFailure | null = null;
    if (replyId !== null) {
      const res = await api.open(replyId);
      if (res.ok) original = res.body.message;
      else originalFailure = res;
    }
    const usersFailure = store.state.loaded.users ? null : await store.loadUsers();
    if (destroyed) return;
    inner.append(h("div", { class: "pane-title" },
      h("a", { href: `#/${listTab}`, class: "link-btn" }, `${GLYPH.back} CANCEL`), h("h2", null, replyId !== null ? "REPLY" : "NEW MESSAGE")));
    const problem = composeLoadFailure(originalFailure, usersFailure);
    if (problem !== null) {
      inner.append(h("div", { class: "err-line" }, problem), retry(() => void renderCompose(replyId)));
      return;
    }
    const me = store.me();
    const to = defaultRecipient(store.state.users, me.id, route.to ?? (original ? replyTarget(original, me.id) : null));
    if (original) inner.append(...replyStrip(original));
    const sel = h("select", { "aria-label": "Recipient" });
    for (const u of store.state.users.filter((x) => x.status === "active")) {
      sel.append(h("option", { value: String(u.id), selected: u.id === to }, `${senderLabel(u)}${u.id === me.id ? " (you)" : ""}`));
    }
    inner.append(h("label", { class: "to-field" }, h("b", null, "TO"), sel));

    // A failed send may still have been saved, so its retry carries the same tx and the server answers with that copy.
    let attempt: SendDirectBody | null = null;
    // onEnd fires once per draft, so a second send cannot start before sendFailed or sendSucceeded.
    const send = async (message: { code: string; text: string | null }): Promise<void> => {
      const recipient = chosenRecipient(sel.value, store.state.users);
      if (recipient === null) {
        // Deferred so the key press that ended the draft registers first and sendFailed's decoder reset clears it.
        queueMicrotask(() => {
          if (!destroyed) composer?.sendFailed(NO_RECIPIENT);
        });
        return;
      }
      const nick = ctx.settings.get().deviceNickname;
      const tx = resendTx(attempt, { to: recipient, code: message.code, text: message.text }, Math.random);
      attempt = { to: recipient, code: message.code, text: message.text, device: nick === "" ? null : nick, tx };
      const res = await api.send(attempt);
      if (destroyed || !composer) return;
      if (!res.ok) {
        composer.sendFailed(sendFailureText(res));
        return;
      }
      attempt = null;
      const u = store.userById(recipient);
      toast(`SENT TO ${u ? u.callsign ?? u.username : "RECIPIENT"}`);
      composer.sendSucceeded();
      await store.loadSent();
      location.hash = "#/sent";
    };
    composer = new Composer({ ctx, place: "messages", streaming: false, onEnd: (message) => void send(message), onChange: () => arrange() });

    const c = composer.els;
    const rowText = h("div", { class: "row" });
    const rowCw = h("div", { class: "row" });
    const rowBelow = h("div", { class: "row" });
    const body = h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } });
    inner.append(body, c.err, h("div", { style: { flex: "1", minHeight: "0" } }), c.key, h("div", { class: "btn-row" }, c.hear, c.sk));
    let lastMode: InputMode | null = null;
    function arrange(): void {
      if (!composer || composer.mode() === lastMode) return;
      lastMode = composer.mode();
      clear(body);
      if (lastMode === "text") {
        rowText.replaceChildren(h("span", { class: "eng" }, "INPUT"), c.modeSeg);
        rowBelow.replaceChildren(c.showCode, h("span", { class: "grow" }), c.counter);
        body.append(rowText, c.text, rowBelow, c.code);
      } else {
        c.showText.classList.add("tog--fill");
        rowCw.replaceChildren(c.modeSeg, c.last, c.showText);
        rowBelow.replaceChildren(h("span", { class: "grow" }), c.counter);
        body.append(rowCw, c.code, c.text, rowBelow);
      }
    }
    arrange();
  }

  function renderPane(): void {
    if (route.name === "message" && route.id !== null) void renderMessage(route.id);
    else if (route.name === "write") void renderCompose(null);
    else if (route.name === "reply" && route.id !== null) void renderCompose(route.id);
    else clear(pane).append(h("div", { class: "pane-empty" }, "NO MESSAGE OPEN"));
  }

  function renderAll(): void {
    renderList();
    renderPeopleCol();
  }

  async function refresh(): Promise<void> {
    const [inbox, sent, users] = await Promise.all([store.loadInbox(), store.loadSent(), store.loadUsers()]);
    failures.inbox = inbox;
    failures.sent = sent;
    failures.users = users;
    if (!destroyed) renderAll();
  }
  const onVisible = (): void => {
    if (!document.hidden) void refresh();
  };

  renderAll();
  renderPane();
  void refresh();
  document.addEventListener("visibilitychange", onVisible);

  return {
    update() {},
    destroy() {
      destroyed = true;
      stopPlayback();
      composer?.destroy();
      document.removeEventListener("visibilitychange", onVisible);
      wrap.remove();
    },
  };
}
