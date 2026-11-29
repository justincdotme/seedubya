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

// Access can answer an expired session with an HTML login page, which must not throw.
export function parseBody(text: string): unknown {
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
