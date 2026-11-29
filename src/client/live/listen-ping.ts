export const LISTEN_PING_MS = 5 * 60_000;

export type ListenPing = { update(state: { connected: boolean; hidden: boolean }): void; stop(): void };

// Only a member's own frames and API calls refresh their last activity, so a member who only listens would read as away.
export function createListenPing(deps: {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
  ping(): void;
}): ListenPing {
  let last = 0;
  let timer: unknown = null;
  let connected = false;
  let stopped = false;

  function cancel(): void {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  }

  function fire(): void {
    timer = null;
    last = deps.now();
    deps.ping();
    timer = deps.setTimer(fire, LISTEN_PING_MS);
  }

  return {
    update(state) {
      if (stopped) return;
      // The upgrade itself counts as activity on the server.
      if (state.connected && !connected) last = deps.now();
      connected = state.connected;
      if (!connected || state.hidden) cancel();
      else if (timer === null) timer = deps.setTimer(fire, Math.max(0, last + LISTEN_PING_MS - deps.now()));
    },
    stop() {
      stopped = true;
      cancel();
    },
  };
}
