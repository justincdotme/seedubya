import { REQUEST_LIMIT_EVENT, parseBody, type RawResponse, type SocketLike, type Transport } from "./transport";

const REQUEST_WINDOW_MS = 60_000;
// Opening a message reloads three lists, so a reader clicking through messages makes dozens of calls a minute.
export const REQUEST_LIMIT = 300;

async function send(method: string, path: string, body?: unknown): Promise<RawResponse> {
  const headers: Record<string, string> = { "X-Requested-With": "XMLHttpRequest" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  try {
    const response = await fetch(path, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? null : JSON.stringify(body),
    });
    return { status: response.status, body: parseBody(await response.text()) };
  } catch {
    return { failed: true };
  }
}

// Cloudflare counts every request against the Free plan's daily allowance, refused or not, so only the page can stop a runaway loop.
// The guard stays tripped until reload because whatever looped once would loop again.
export function createRequest(now: () => number, onTrip: () => void): Transport["request"] {
  let recent: number[] = [];
  let tripped = false;
  return async (method, path, body) => {
    if (tripped) return { failed: true };
    const at = now();
    recent = recent.filter((time) => at - time < REQUEST_WINDOW_MS);
    if (recent.length >= REQUEST_LIMIT) {
      tripped = true;
      onTrip();
      return { failed: true };
    }
    recent.push(at);
    return send(method, path, body);
  };
}

function connect(path: string): SocketLike {
  const url = new URL(path, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(url);
  const socket: SocketLike = {
    // send() throws while CONNECTING and silently drops data once CLOSING or CLOSED; only OPEN delivers.
    send: (data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    },
    close: (code) => ws.close(code),
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event: MessageEvent) => {
    if (typeof event.data === "string") socket.onmessage?.(event.data);
  };
  ws.onclose = (event: CloseEvent) => socket.onclose?.(event.code);
  return socket;
}

export const transport: Transport = {
  request: createRequest(
    () => performance.now(),
    () => window.dispatchEvent(new Event(REQUEST_LIMIT_EVENT)),
  ),
  connect,
};
