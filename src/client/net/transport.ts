export type RawResponse = { status: number; body: unknown } | { failed: true };
export type SocketLike = {
  send(data: string): void;
  close(code?: number): void;
  onopen: (() => void) | null;
  onmessage: ((data: string) => void) | null;
  onclose: ((code: number) => void) | null;
};
export type Transport = {
  request(method: string, path: string, body?: unknown): Promise<RawResponse>;
  connect(path: string): SocketLike;
};

// The real transport sits behind an alias the mock replaces, so it tells the app about its tripped request guard through window.
export const REQUEST_LIMIT_EVENT = "seedubya:request-limit";

// Access can answer an expired session with an HTML login page, which must not throw.
export function parseBody(text: string): unknown {
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
