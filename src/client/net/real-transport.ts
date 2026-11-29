import { parseBody, type RawResponse, type SocketLike, type Transport } from "./transport";

async function request(method: string, path: string, body?: unknown): Promise<RawResponse> {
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

export const transport: Transport = { request, connect };
