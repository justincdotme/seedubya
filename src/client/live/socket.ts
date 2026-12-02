import { CLOSE_FULL, CLOSE_RATE, CLOSE_REMOVED, PING, PONG, parseServerFrame } from "../../shared/protocol";
import type { ClientFrame, ServerFrame } from "../../shared/protocol";
import type { Api } from "../net/api";
import type { SocketLike, Transport } from "../net/transport";
import { backoffDelay } from "./backoff";

export type ConnState = "idle" | "connecting" | "connected" | "reconnecting" | "stopped";
export type StopReason = "removed" | "rate" | "full" | "expired" | "not_member" | "failed";
export type ConnStatus = { state: ConnState; retryInMs?: number; reason?: StopReason };
export type RoomSocketDeps = {
  transport: Transport;
  api: Api;
  device(): string;
  random(): number;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
  hidden(): boolean;
  online(): boolean;
  onFrame(frame: ServerFrame): void;
  onStatus(status: ConnStatus): void;
};
export type RoomSocket = {
  open(): void;
  close(): void;
  send(frame: ClientFrame): boolean;
  reconnect(): void;
  visibilityChanged(): void;
  onlineChanged(): void;
};

const PING_EVERY_MS = 30_000;
const PONG_WAIT_MS = 10_000;
const STABLE_MS = 10_000;
const PROBE_AFTER = 5;
const MAX_FAILURES = 20;
const NORMAL_CLOSURE = 1000;
const ABNORMAL_CLOSURE = 1006;

function roomPath(device: string): string {
  return device ? `/ws?device=${encodeURIComponent(device)}` : "/ws";
}

export function createRoomSocket(deps: RoomSocketDeps): RoomSocket {
  let state: ConnState = "idle";
  let reason: StopReason | null = null;
  let socket: SocketLike | null = null;
  let openedAt: number | null = null;
  let failures = 0;
  let paused = false;
  // Bumped whenever the member leaves or restarts, so a probe answer from before is ignored.
  let generation = 0;
  let retryTimer: unknown = null;
  let pingTimer: unknown = null;
  let pongTimer: unknown = null;

  function report(status: ConnStatus): void {
    state = status.state;
    deps.onStatus(status);
  }

  function cancel(timer: unknown): null {
    if (timer !== null) deps.clearTimer(timer);
    return null;
  }

  function clearTimers(): void {
    retryTimer = cancel(retryTimer);
    pingTimer = cancel(pingTimer);
    pongTimer = cancel(pongTimer);
  }

  // Handlers come off first, so a late event from a socket this code gave up on changes nothing.
  function release(code?: number): void {
    const current = socket;
    if (!current) return;
    socket = null;
    openedAt = null;
    current.onopen = null;
    current.onmessage = null;
    current.onclose = null;
    current.close(code);
  }

  function connect(): void {
    if (socket) return;
    const status: ConnStatus = { state: failures === 0 ? "connecting" : "reconnecting" };
    paused = deps.hidden() || !deps.online();
    if (!paused) {
      const created = deps.transport.connect(roomPath(deps.device()));
      socket = created;
      created.onopen = opened;
      created.onmessage = received;
      created.onclose = lost;
    }
    report(status);
  }

  function opened(): void {
    openedAt = deps.now();
    report({ state: "connected" });
    schedulePing();
  }

  function schedulePing(): void {
    pingTimer = deps.setTimer(() => {
      pingTimer = null;
      socket?.send(PING);
      pongTimer = deps.setTimer(() => {
        pongTimer = null;
        lost(ABNORMAL_CLOSURE);
      }, PONG_WAIT_MS);
      schedulePing();
    }, PING_EVERY_MS);
  }

  function received(data: string): void {
    if (data === PONG) {
      pongTimer = cancel(pongTimer);
      return;
    }
    const frame = parseServerFrame(data);
    if (frame) deps.onFrame(frame);
  }

  function lost(code: number): void {
    const stable = openedAt !== null && deps.now() - openedAt >= STABLE_MS;
    clearTimers();
    release();
    if (code === CLOSE_REMOVED) return stop("removed");
    if (code === CLOSE_RATE) return stop("rate");
    if (code === CLOSE_FULL) return stop("full");
    failures = stable ? 1 : failures + 1;
    if (failures >= MAX_FAILURES) return stop("failed");
    // A refused upgrade has no close code, so only the API can tell a lost session from a bad network.
    if (failures === PROBE_AFTER) probe();
    const delay = backoffDelay(failures - 1, deps.random());
    retryTimer = deps.setTimer(() => {
      retryTimer = null;
      connect();
    }, delay);
    report({ state: "reconnecting", retryInMs: delay });
  }

  function probe(): void {
    const asked = generation;
    void deps.api.me().then((result) => {
      if (asked !== generation || state === "stopped" || result.ok) return;
      if (result.error === "expired") stop("expired");
      else if (result.error === "not_member") stop("not_member");
    });
  }

  function stop(why: StopReason): void {
    clearTimers();
    release();
    paused = false;
    reason = why;
    report({ state: "stopped", reason: why });
  }

  function resume(): void {
    if (paused && !deps.hidden() && deps.online()) connect();
  }

  return {
    open() {
      if (state !== "idle") return;
      generation += 1;
      failures = 0;
      reason = null;
      connect();
    },
    close() {
      generation += 1;
      clearTimers();
      release(NORMAL_CLOSURE);
      paused = false;
      failures = 0;
      report({ state: "idle" });
    },
    send(frame) {
      if (state !== "connected" || !socket) return false;
      socket.send(JSON.stringify(frame));
      return true;
    },
    reconnect() {
      if (state !== "stopped" || (reason !== "failed" && reason !== "full")) return;
      generation += 1;
      failures = 0;
      reason = null;
      connect();
    },
    visibilityChanged: resume,
    onlineChanged: resume,
  };
}
