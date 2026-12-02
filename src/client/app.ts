import type { AppContext, View } from "./context";
import { REQUEST_LIMIT_EVENT } from "./net/transport";
import { parseRoute, type Route, type RouteName } from "./route";
import type { Settings } from "./settings";
import { clear, h, lamp, toast } from "./ui/dom";
import { createSoundBanner } from "./ui/sound-banner";
import { callsignError, senderLabel } from "./ui/view-model";
import { mountLive } from "./views/live";
import { mountMessages } from "./views/messages";
import { openCalibration, openHelp, openSettings } from "./views/sheets";

export type App = { boot(): Promise<void>; expired(): void; notMember(username: string | null): void };

const STATE_ROUTES = new Set<RouteName>(["welcome", "not-invited", "session-expired"]);

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html is missing #${id}`);
  return el as T;
}

export function createApp(ctx: AppContext): App {
  const els = {
    app: byId("app"),
    idPlate: byId("id-plate"),
    roomCount: byId("room-count"),
    navMessages: byId("nav-messages"),
    navLive: byId("nav-live"),
    soundBanner: byId("sound-banner"),
    soundButton: byId("btn-sound"),
    sysBanner: byId("sys-banner"),
    view: byId("view"),
    help: byId("btn-help"),
    settings: byId("btn-settings"),
  };
  let view: View | null = null;
  let viewKind: "messages" | "live" | null = null;
  let closeOverlay: (() => void) | null = null;
  let baseHash = "#/inbox";
  let booted = false;
  let expiredShown = false;
  let notInvitedShown = false;

  const setCurrent = (el: HTMLElement, on: boolean): void => {
    if (on) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  };

  function refreshChrome(): void {
    const me = ctx.store.state.me;
    // The state pages come before the router starts, so the mode switch there leads nowhere and stays unlit.
    if (!booted || !me) return;
    els.idPlate.replaceChildren(h("i"), senderLabel(me, ctx.settings.get().deviceNickname), h("i"));
    const n = ctx.store.roomDevices();
    els.roomCount.replaceChildren(lamp(n ? "green" : ""), String(n));
    setCurrent(els.navMessages, viewKind !== "live");
    setCurrent(els.navLive, viewKind === "live");
    const unread = ctx.store.unreadCount();
    document.title = `${unread ? `(${unread}) ` : ""}seedubya`;
  }

  const soundBanner = createSoundBanner({
    running: () => ctx.audio.running(),
    setHidden: (hidden) => {
      els.soundBanner.hidden = hidden;
    },
    nextFrame: (fn) => requestAnimationFrame(fn),
  });
  const unlock = (): void => {
    void ctx.audio.unlock();
  };
  const nudge = (): void => ctx.activity.nudge();
  const applySettings = (s: Settings): void => {
    ctx.audio.setMute("own", s.muteOwn);
    ctx.audio.setMute("incoming", s.muteIncoming);
    refreshChrome();
  };
  const reloadButton = (label: string, cls: string): HTMLButtonElement =>
    h("button", { type: "button", class: cls, onclick: () => location.reload() }, label);

  function closeView(): void {
    if (closeOverlay) {
      const close = closeOverlay;
      closeOverlay = null;
      close();
    }
    view?.destroy();
    view = null;
    viewKind = null;
  }

  function fullState(title: string, paragraphs: string[], extra: Node | null = null): void {
    closeView();
    clear(els.view).append(h("div", { class: "full-state" },
      h("article", { class: "msg-card" }, h("h1", null, title), paragraphs.map((p) => h("p", null, p)), extra)));
  }

  function showExpired(): void {
    if (expiredShown) return;
    expiredShown = true;
    if (!booted) {
      history.replaceState(null, "", "#/session-expired");
      fullState("SESSION EXPIRED", ["Your sign-in has ended. Reload the page to sign in again."], reloadButton("RELOAD", "btn btn--dark"));
      return;
    }
    clear(els.sysBanner).append(h("span", null, "SESSION EXPIRED. RELOAD TO SIGN IN AGAIN."), reloadButton("RELOAD", "btn btn--ivory btn--small"));
    els.sysBanner.hidden = false;
  }

  function showRequestLimit(): void {
    clear(els.sysBanner).append(h("span", null, "THIS PAGE MADE TOO MANY REQUESTS. RELOAD TO CONTINUE."), reloadButton("RELOAD", "btn btn--ivory btn--small"));
    els.sysBanner.hidden = false;
  }

  function showNotInvited(username: string | null): void {
    if (notInvitedShown) return;
    notInvitedShown = true;
    // The page is final until reload, so no later hash change may mount a view that calls the API again.
    window.removeEventListener("hashchange", onRoute);
    history.replaceState(null, "", "#/not-invited");
    els.app.classList.add("is-blocked");
    fullState("NOT INVITED", [
      `You are signed in as ${username ?? ctx.store.state.me?.username ?? "an unknown address"}.`,
      "This station only admits invited members. Ask a member to invite this address, then reload.",
    ]);
  }

  function mountView(route: Route): void {
    const kind = route.name === "live" || route.name === "live-room" ? "live" : "messages";
    if (view && viewKind === "live" && kind === "live") {
      view.update(route);
      refreshChrome();
      return;
    }
    view?.destroy();
    view = null;
    clear(els.view);
    viewKind = kind;
    refreshChrome();
    view = kind === "live" ? mountLive(els.view, route, ctx) : mountMessages(els.view, route, ctx);
    els.app.classList.toggle("is-live", kind === "live");
  }

  function onRoute(): void {
    const route = parseRoute(location.hash);
    if (closeOverlay) {
      const close = closeOverlay;
      closeOverlay = null;
      close();
    }
    if (STATE_ROUTES.has(route.name)) {
      history.replaceState(null, "", "#/inbox");
      onRoute();
      return;
    }
    if (route.overlay) {
      if (!view) mountView(parseRoute(baseHash));
      const close = (): void => {
        location.hash = baseHash;
      };
      if (route.overlay === "settings") closeOverlay = openSettings(ctx, { close, tipOpen: route.tip });
      else if (route.overlay === "calibrate") closeOverlay = openCalibration(ctx, { close: () => { location.hash = "#/settings"; } });
      else closeOverlay = openHelp(ctx, { close });
      return;
    }
    baseHash = location.hash || "#/inbox";
    mountView(route);
  }

  function start(): void {
    if (booted) return;
    booted = true;
    const entry = parseRoute(location.hash);
    if (STATE_ROUTES.has(entry.name) || location.hash === "") history.replaceState(null, "", "#/inbox");
    if (entry.overlay) baseHash = "#/inbox";
    window.addEventListener("hashchange", onRoute);
    document.addEventListener("pointerdown", nudge, { passive: true });
    document.addEventListener("keydown", nudge, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) nudge();
    });
    refreshChrome();
    onRoute();
    // The messages view loads the inbox itself; the live view does not, and the unread count in the title needs it.
    if (viewKind === "live") void ctx.store.loadInbox();
  }

  function welcome(): void {
    history.replaceState(null, "", "#/welcome");
    const input = h("input", { class: "paper", placeholder: "e.g. N0CALL", maxlength: "10", autocapitalize: "characters", "aria-label": "Callsign" });
    const err = h("div", { class: "form-err", role: "alert", style: { color: "#8a2b1f" } });
    const save = h("button", { type: "button", class: "btn btn--dark" }, "SAVE CALLSIGN");
    save.addEventListener("click", async () => {
      // A second tap would send a second PUT while the first is in flight.
      save.disabled = true;
      err.textContent = "";
      const res = await ctx.api.setCallsign(input.value);
      if (!res.ok) {
        save.disabled = false;
        err.textContent = callsignError(res);
        return;
      }
      ctx.store.setMe(res.body.user);
      toast(`WELCOME, ${res.body.user.callsign ?? ""}`);
      start();
    });
    fullState("CHOOSE YOUR CALLSIGN",
      [`You are signed in as ${ctx.store.me().username}. Others will see your callsign next to this address.`],
      h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } }, input, err, save));
  }

  return {
    expired: showExpired,
    notMember: showNotInvited,
    async boot() {
      window.addEventListener(REQUEST_LIMIT_EVENT, showRequestLimit);
      document.addEventListener("pointerdown", () => {
        soundBanner.pointerDown();
        unlock();
      }, { capture: true });
      // A touch or pen grants the user activation that resume needs on release, not on press.
      document.addEventListener("pointerup", () => {
        unlock();
        soundBanner.pointerEnd();
      }, { capture: true });
      document.addEventListener("pointercancel", soundBanner.pointerEnd, { capture: true });
      document.addEventListener("keydown", unlock, { capture: true });
      ctx.audio.onStateChange(soundBanner.paint);
      els.soundButton.addEventListener("click", unlock);
      soundBanner.paint();
      els.settings.addEventListener("click", () => { location.hash = "#/settings"; });
      els.help.addEventListener("click", () => { location.hash = "#/help"; });
      ctx.store.subscribe(refreshChrome);
      ctx.settings.subscribe(applySettings);
      applySettings(ctx.settings.get());

      const me = await ctx.store.loadMe();
      if (!me.ok) {
        if (me.error === "not_member") showNotInvited(me.username ?? null);
        else if (me.error === "expired") showExpired();
        else fullState("CANNOT REACH THE STATION", ["Check your connection and try again."], reloadButton("RETRY", "btn btn--dark"));
        return;
      }
      if (me.body.user.callsign === null) welcome();
      else start();
    },
  };
}
