export type RouteName =
  | "inbox" | "sent" | "people" | "message" | "write" | "reply" | "live" | "live-room"
  | "settings" | "help" | "welcome" | "not-invited" | "session-expired";

export type Route = {
  name: RouteName;
  id: number | null;
  to: number | null;
  from: "sent" | null;
  overlay: "settings" | "calibrate" | "help" | null;
  tip: boolean;
  hash: string;
};

const PLAIN = new Set<RouteName>(["inbox", "sent", "people", "live", "welcome", "not-invited", "session-expired"]);

const numeric = (part: string | undefined): number | null => (part !== undefined && /^\d+$/.test(part) ? Number(part) : null);

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path = "", query = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  const head = parts[0] ?? "inbox";
  const from = new URLSearchParams(query).get("from") === "sent" ? "sent" : null;
  const route: Route = { name: "inbox", id: null, to: null, from, overlay: null, tip: false, hash };

  if (head === "message" || head === "reply") {
    const id = numeric(parts[1]);
    if (id !== null) return { ...route, name: head, id };
    return route;
  }
  if (head === "write") return { ...route, name: "write", to: numeric(parts[1]) };
  if (head === "live") return { ...route, name: parts[1] === "room" ? "live-room" : "live" };
  if (head === "settings") {
    return { ...route, name: "settings", overlay: parts[1] === "calibrate" ? "calibrate" : "settings", tip: parts[1] === "nickname" };
  }
  if (head === "help") return { ...route, name: "help", overlay: "help" };
  if (PLAIN.has(head as RouteName)) return { ...route, name: head as RouteName };
  return route;
}
