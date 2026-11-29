import type { AppContext, View } from "../context";
import type { Route } from "../route";
import { h } from "../ui/dom";

export function mountMessages(root: HTMLElement, _route: Route, _ctx: AppContext): View {
  const wrap = h("div", { class: "msgs" },
    h("section", { class: "msgs-list", "aria-label": "Messages list" }),
    h("section", { class: "msgs-pane", "aria-label": "Message" }, h("div", { class: "pane-empty" }, "NO MESSAGE OPEN")),
    h("aside", { class: "msgs-people", "aria-label": "People" }));
  root.append(wrap);
  return { update() {}, destroy: () => wrap.remove() };
}
