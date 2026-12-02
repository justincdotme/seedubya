import { describe, expect, it, vi } from "vitest";
import { createRoomSocket, type ConnStatus, type StopReason } from "../../../src/client/live/socket";
import { createApi, type Api, type ApiResult } from "../../../src/client/net/api";
import type { SocketLike, Transport } from "../../../src/client/net/transport";
import type { MeResponse, ServerFrame } from "../../../src/shared/protocol";

class FakeSocket implements SocketLike {
  readonly path: string;
  readonly sent: string[] = [];
  closed = false;
  closeCode: number | undefined = undefined;
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: ((code: number) => void) | null = null;

  constructor(path: string) {
    this.path = path;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number): void {
    this.closed = true;
    this.closeCode = code;
  }

  accept(): void {
    this.onopen?.();
  }

  receive(data: string): void {
    this.onmessage?.(data);
  }

  drop(code = 1006): void {
    this.onclose?.(code);
  }
}

type Timer = { id: number; at: number; fn: () => void };

function fakeClock() {
  let now = 0;
  let nextId = 1;
  let timers: Timer[] = [];
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number): unknown => {
      const id = nextId++;
      timers.push({ id, at: now + ms, fn });
      return id;
    },
    clearTimer: (id: unknown): void => {
      timers = timers.filter((timer) => timer.id !== id);
    },
    pending: () => timers.length,
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        const due = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        timers = timers.filter((timer) => timer !== due);
        now = due.at;
        due.fn();
      }
      now = end;
    },
  };
}

const ME_OK: ApiResult<MeResponse> = {
  ok: true,
  status: 200,
  body: {
    user: {
      id: 7,
      username: "you@example.com",
      callsign: "N0CALL",
      status: "active",
      isAdmin: false,
      lastActiveAt: null,
      online: true,
      inRoom: 1,
    },
    onlineTimeoutMinutes: 10,
    roomHistoryMax: 200,
  },
};

function setup(options: { device?: string; me?: ApiResult<MeResponse>; api?: Api } = {}) {
  const clock = fakeClock();
  const sockets: FakeSocket[] = [];
  const statuses: ConnStatus[] = [];
  const frames: ServerFrame[] = [];
  const env = { hidden: false, online: true };
  const me = vi.fn(async () => options.me ?? ME_OK);
  const transport: Transport = {
    request: async () => ({ failed: true }),
    connect: (path) => {
      const socket = new FakeSocket(path);
      sockets.push(socket);
      return socket;
    },
  };
  const room = createRoomSocket({
    transport,
    api: options.api ?? ({ me } as unknown as Api),
    device: () => options.device ?? "",
    random: () => 0.5,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    hidden: () => env.hidden,
    online: () => env.online,
    onFrame: (frame) => {
      frames.push(frame);
    },
    onStatus: (status) => {
      statuses.push(status);
    },
  });
  const last = (): FakeSocket => {
    const socket = sockets[sockets.length - 1];
    if (!socket) throw new Error("no socket opened");
    return socket;
  };
  const status = (): ConnStatus | undefined => statuses[statuses.length - 1];
  const failTimes = (count: number): void => {
    for (let i = 0; i < count; i++) {
      last().drop();
      const wait = status()?.retryInMs;
      if (wait === undefined) return;
      clock.advance(wait);
    }
  };
  return { room, clock, sockets, statuses, frames, env, me, last, status, failTimes };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("createRoomSocket", () => {
  it.each<[string, string]>([
    ["Phone 2", "/ws?device=Phone%202"],
    ["", "/ws"],
  ])("upgrades with device %j on %s", (device, path) => {
    const h = setup({ device });
    h.room.open();
    expect(h.last().path).toBe(path);
  });

  it("reports connecting and connected and forwards parsed frames only", () => {
    const h = setup();
    h.room.open();
    expect(h.statuses).toEqual([{ state: "connecting" }]);
    h.last().accept();
    expect(h.status()).toEqual({ state: "connected" });
    const hello: ServerFrame = { t: "hello", you: 7, self: "q7", room: [{ c: "q7", u: 7, d: "Phone" }] };
    h.last().receive(JSON.stringify(hello));
    h.last().receive("pong");
    h.last().receive("{not json");
    expect(h.frames).toEqual([hello]);
  });

  it("waits a full-jitter backoff before each new attempt", () => {
    const h = setup();
    h.room.open();
    for (const [index, wait] of [500, 1000, 2000, 4000].entries()) {
      h.last().drop();
      expect(h.status()).toEqual({ state: "reconnecting", retryInMs: wait });
      h.clock.advance(wait - 1);
      expect(h.sockets).toHaveLength(index + 1);
      h.clock.advance(1);
      expect(h.sockets).toHaveLength(index + 2);
      expect(h.status()).toEqual({ state: "reconnecting" });
    }
  });

  it.each<[number, number]>([
    [9_999, 1000],
    [10_000, 500],
  ])("after a connection open for %i ms waits %i ms", (openFor, wait) => {
    const h = setup();
    h.room.open();
    h.last().drop();
    h.clock.advance(500);
    h.last().accept();
    h.clock.advance(openFor);
    h.last().drop();
    expect(h.status()).toEqual({ state: "reconnecting", retryInMs: wait });
  });

  it("pauses while hidden and resumes once on becoming visible", () => {
    const h = setup();
    h.room.open();
    h.last().drop();
    h.env.hidden = true;
    h.clock.advance(500);
    expect(h.sockets).toHaveLength(1);
    expect(h.status()).toEqual({ state: "reconnecting" });
    h.room.visibilityChanged();
    expect(h.sockets).toHaveLength(1);
    h.env.hidden = false;
    h.room.visibilityChanged();
    h.room.visibilityChanged();
    expect(h.sockets).toHaveLength(2);
  });

  it("does not cut a running wait short when the tab becomes visible", () => {
    const h = setup();
    h.room.open();
    h.last().drop();
    h.env.hidden = true;
    h.room.visibilityChanged();
    h.clock.advance(200);
    h.env.hidden = false;
    h.room.visibilityChanged();
    expect(h.sockets).toHaveLength(1);
    h.clock.advance(299);
    expect(h.sockets).toHaveLength(1);
    h.clock.advance(1);
    expect(h.sockets).toHaveLength(2);
  });

  it("pauses while offline, also before the first attempt, and resumes once on the online event", () => {
    const h = setup();
    h.env.online = false;
    h.room.open();
    expect(h.sockets).toHaveLength(0);
    expect(h.status()).toEqual({ state: "connecting" });
    h.env.online = true;
    h.room.onlineChanged();
    h.room.onlineChanged();
    expect(h.sockets).toHaveLength(1);
    h.last().drop();
    h.env.online = false;
    h.clock.advance(500);
    expect(h.sockets).toHaveLength(1);
    h.env.online = true;
    h.room.onlineChanged();
    expect(h.sockets).toHaveLength(2);
  });

  it("probes /api/me once after five straight failures, not on later multiples", async () => {
    const h = setup();
    h.room.open();
    h.failTimes(10);
    await settle();
    expect(h.me).toHaveBeenCalledTimes(1);
    expect(h.status()).toEqual({ state: "reconnecting" });
    expect(h.sockets).toHaveLength(11);
  });

  it.each<[string, ApiResult<MeResponse>, StopReason]>([
    ["an expired session", { ok: false, status: 401, error: "expired" }, "expired"],
    ["a caller who is not a member", { ok: false, status: 403, error: "not_member", username: "stranger@example.com" }, "not_member"],
    ["a not_member answer with no HTTP status after the session-end latch", { ok: false, status: 0, error: "not_member" }, "not_member"],
  ])("stops for good when the probe finds %s", async (_name, me, reason) => {
    const h = setup({ me });
    h.room.open();
    h.failTimes(4);
    h.last().drop();
    await settle();
    expect(h.status()).toEqual({ state: "stopped", reason });
    expect(h.clock.pending()).toBe(0);
    const seen = h.statuses.length;
    h.clock.advance(120_000);
    h.room.reconnect();
    expect(h.sockets).toHaveLength(5);
    expect(h.statuses).toHaveLength(seen);
  });

  it("lets a not_member probe answer end the session through the API layer", async () => {
    const hooks = { onExpired: vi.fn(), onNotMember: vi.fn(), onContact: vi.fn() };
    const refusing: Transport = {
      request: async () => ({ status: 403, body: { error: "not_member" } }),
      connect: () => {
        throw new Error("not used");
      },
    };
    const h = setup({ api: createApi(refusing, hooks) });
    h.room.open();
    h.failTimes(4);
    h.last().drop();
    await settle();
    expect(h.status()).toEqual({ state: "stopped", reason: "not_member" });
    expect(hooks.onNotMember).toHaveBeenCalledTimes(1);
    expect(hooks.onExpired).not.toHaveBeenCalled();
  });

  it("ignores a probe that answers after the room was left", async () => {
    const h = setup({ me: { ok: false, status: 401, error: "expired" } });
    h.room.open();
    h.failTimes(4);
    h.last().drop();
    h.room.close();
    await settle();
    expect(h.status()).toEqual({ state: "idle" });
  });

  it("keeps a removal stop when a late probe answer says expired", async () => {
    const h = setup();
    let answer: (result: ApiResult<MeResponse>) => void = () => {};
    h.me.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    h.room.open();
    h.failTimes(5);
    h.last().drop(4403);
    expect(h.status()).toEqual({ state: "stopped", reason: "removed" });
    answer({ ok: false, status: 401, error: "expired" });
    await settle();
    expect(h.status()).toEqual({ state: "stopped", reason: "removed" });
  });

  it.each<[number, StopReason, number]>([
    [4403, "removed", 1],
    [4429, "rate", 1],
    [4503, "full", 2],
  ])("stops without retrying on close code %i (%s); sockets after reconnect: %i", (code, reason, afterReconnect) => {
    const h = setup();
    h.room.open();
    h.last().accept();
    h.last().drop(code);
    expect(h.status()).toEqual({ state: "stopped", reason });
    expect(h.clock.pending()).toBe(0);
    h.room.reconnect();
    expect(h.sockets).toHaveLength(afterReconnect);
  });

  it("stops after 20 failed attempts and only then lets reconnect start over", () => {
    const h = setup();
    h.room.open();
    h.room.reconnect();
    expect(h.sockets).toHaveLength(1);
    h.failTimes(20);
    expect(h.status()).toEqual({ state: "stopped", reason: "failed" });
    expect(h.sockets).toHaveLength(20);
    expect(h.clock.pending()).toBe(0);
    h.room.reconnect();
    expect(h.sockets).toHaveLength(21);
    expect(h.status()).toEqual({ state: "connecting" });
    h.last().drop();
    expect(h.status()).toEqual({ state: "reconnecting", retryInMs: 500 });
  });

  it("pings every 30 seconds and treats a missing pong as a dead connection", () => {
    const h = setup();
    h.room.open();
    const first = h.last();
    first.accept();
    h.clock.advance(29_999);
    expect(first.sent).toEqual([]);
    h.clock.advance(1);
    expect(first.sent).toEqual(["ping"]);
    first.receive("pong");
    h.clock.advance(10_000);
    expect(first.closed).toBe(false);
    h.clock.advance(20_000);
    expect(first.sent).toEqual(["ping", "ping"]);
    h.clock.advance(9_999);
    expect(first.closed).toBe(false);
    h.clock.advance(1);
    expect(first.closed).toBe(true);
    expect(h.status()).toEqual({ state: "reconnecting", retryInMs: 500 });
    const seen = h.statuses.length;
    first.drop();
    expect(h.statuses).toHaveLength(seen);
  });

  it.each<[string, (h: ReturnType<typeof setup>) => void]>([
    ["connecting", (h) => h.room.open()],
    [
      "connected with a pong due",
      (h) => {
        h.room.open();
        h.last().accept();
        h.clock.advance(30_000);
      },
    ],
    [
      "waiting to retry",
      (h) => {
        h.room.open();
        h.last().drop();
      },
    ],
    [
      "paused while hidden",
      (h) => {
        h.room.open();
        h.last().drop();
        h.env.hidden = true;
        h.clock.advance(500);
      },
    ],
  ])("clears every timer when the room is left while %s", (_name, arrange) => {
    const h = setup();
    arrange(h);
    const opened = h.sockets.length;
    h.room.close();
    expect(h.clock.pending()).toBe(0);
    expect(h.status()).toEqual({ state: "idle" });
    h.env.hidden = false;
    h.room.visibilityChanged();
    h.clock.advance(120_000);
    expect(h.sockets).toHaveLength(opened);
    const seen = h.statuses.length;
    h.last().drop();
    expect(h.statuses).toHaveLength(seen);
  });

  it("closes an open socket with code 1000 when the room is left", () => {
    const h = setup();
    h.room.open();
    h.last().accept();
    h.room.close();
    expect(h.last().closed).toBe(true);
    expect(h.last().closeCode).toBe(1000);
  });

  it("sends frames only while connected", () => {
    const h = setup();
    const frame = { t: "sym", tx: "k3f9a1b2", s: ".- " } as const;
    h.room.open();
    expect(h.room.send(frame)).toBe(false);
    h.last().accept();
    expect(h.room.send(frame)).toBe(true);
    expect(h.last().sent).toEqual(['{"t":"sym","tx":"k3f9a1b2","s":".- "}']);
    h.last().drop();
    expect(h.room.send(frame)).toBe(false);
  });
});
