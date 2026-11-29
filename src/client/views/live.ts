import type { AppContext, View } from "../context";
import type { Route } from "../route";
import { h } from "../ui/dom";

export function mountLive(root: HTMLElement, _route: Route, _ctx: AppContext): View {
  const wrap = h("div", { class: "live" },
    h("section", { class: "live-main", "aria-label": "Live room" }),
    h("aside", { class: "roster", "aria-label": "Room list" }));
  root.append(wrap);
  return { update() {}, destroy: () => wrap.remove() };
}
