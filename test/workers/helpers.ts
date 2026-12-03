import { env } from "cloudflare:workers";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { StationApi } from "../../src/station/station";
import { createWorker } from "../../src/worker/app";
import type { ApiResult } from "../../src/worker/router";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import type { InviteResponse, MeResponse, UserDto } from "../../src/shared/protocol";
import { parseServerFrame, type ServerFrame } from "../../src/shared/protocol";

export const ORIGIN = "https://cw.example.com";
export const ISSUER = "https://access.example.com";
export const AUDIENCE = "test-aud";

const KEY_ID = "test-key";
const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
export type TestRequest = Request<unknown, IncomingRequestCfProperties>;

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;
let trustedPair: Promise<KeyPair> | undefined;
let strangerPair: Promise<KeyPair> | undefined;
let worker: Promise<ExportedHandler<Env>> | undefined;

function trusted(): Promise<KeyPair> {
  trustedPair ??= generateKeyPair("RS256");
  return trustedPair;
}

function stranger(): Promise<KeyPair> {
  strangerPair ??= generateKeyPair("RS256");
  return strangerPair;
}

export type TokenOptions = {
  email?: string | null;
  issuer?: string;
  audience?: string;
  expiresAt?: number | null;
  signer?: "trusted" | "stranger";
};

export async function token(options: TokenOptions = {}): Promise<string> {
  const { privateKey } = await (options.signer === "stranger" ? stranger() : trusted());
  const now = Math.floor(Date.now() / 1000);
  const claims = options.email === null ? {} : { email: options.email ?? "you@example.com" };
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? AUDIENCE)
    .setIssuedAt(now - 60);
  if (options.expiresAt !== null) jwt.setExpirationTime(options.expiresAt ?? now + 300);
  return jwt.sign(privateKey);
}

export function testWorker(): Promise<ExportedHandler<Env>> {
  worker ??= (async () => {
    const jwk = await exportJWK((await trusted()).publicKey);
    const keys = createLocalJWKSet({ keys: [{ ...jwk, kid: KEY_ID, alg: "RS256" }] });
    return createWorker(() => keys);
  })();
  return worker;
}

export type RequestOptions = {
  method?: string;
  token?: string;
  cookie?: string;
  origin?: string | null;
  upgrade?: boolean;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
};

export function buildRequest(path: string, options: RequestOptions = {}): TestRequest {
  const headers = new Headers(options.headers);
  if (options.token !== undefined) headers.set("Cf-Access-Jwt-Assertion", options.token);
  if (options.cookie !== undefined) headers.set("Cookie", options.cookie);
  if (options.origin !== null) headers.set("Origin", options.origin ?? ORIGIN);
  if (options.upgrade === true) headers.set("Upgrade", "websocket");
  const body = options.body === undefined ? options.rawBody : JSON.stringify(options.body);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return new IncomingRequest(new URL(path, ORIGIN), {
    method: options.method ?? "GET",
    headers,
    body: body ?? null,
  });
}

// createWorker's handler never reads ctx, so an inert one keeps these tests off the plugin's context helpers.
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

export async function send(request: TestRequest, overrides: Partial<Env> = {}): Promise<Response> {
  const handler = (await testWorker()).fetch;
  if (handler === undefined) throw new Error("the worker has no fetch handler");
  return handler(request, { ...env, ...overrides }, ctx);
}

export function fakeAssets(): { binding: Fetcher; seen: Request[] } {
  const seen: Request[] = [];
  const binding = {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const request = new Request(input, init);
      seen.push(request);
      return new Response(`asset ${new URL(request.url).pathname}`, {
        headers: { "Content-Type": "text/plain" },
      });
    },
  };
  return { binding: binding as unknown as Fetcher, seen };
}

export type StationCall = { method: string; args: unknown[] };

const STATION_METHODS = [
  "me", "setCallsign", "activity", "listUsers", "invite",
  "removeUser", "listMessages", "sendDirect", "openMessage", "unmask",
] as const satisfies ReadonlyArray<keyof StationApi>;

export function fakeStation(): { binding: Env["STATION"]; calls: StationCall[]; forwarded: Request[] } {
  const calls: StationCall[] = [];
  const forwarded: Request[] = [];
  const stub: Record<string, unknown> = {
    async fetch(request: Request): Promise<Response> {
      forwarded.push(request);
      return new Response("forwarded");
    },
  };
  for (const method of STATION_METHODS) {
    stub[method] = async (...args: unknown[]): Promise<ApiResult> => {
      calls.push({ method, args });
      return { status: 200, body: { method } };
    };
  }
  return { binding: { getByName: () => stub } as unknown as Env["STATION"], calls, forwarded };
}

export type ApiReply = { status: number; body: unknown };

export async function api(email: string, method: string, path: string, body?: unknown): Promise<ApiReply> {
  const response = await send(buildRequest(path, { method, body, token: await token({ email }) }));
  const text = await response.text();
  return { status: response.status, body: text === "" ? null : (JSON.parse(text) as unknown) };
}

export async function signIn(email: string): Promise<UserDto> {
  const reply = await api(email, "GET", "/api/me");
  if (reply.status !== 200) throw new Error(`${email} could not sign in: ${reply.status}`);
  return (reply.body as MeResponse).user;
}

export async function inviteOnly(email: string): Promise<UserDto> {
  const reply = await api("you@example.com", "POST", "/api/users", { email });
  if (reply.status !== 201) throw new Error(`inviting ${email} answered ${reply.status}`);
  return (reply.body as InviteResponse).user;
}

export async function addMember(email: string): Promise<UserDto> {
  await inviteOnly(email);
  return signIn(email);
}

export function stationStub() {
  return env.STATION.getByName("station");
}

export function inStation<T>(work: (sql: SqlStorage) => T): Promise<T> {
  return runInDurableObject(stationStub(), (_instance, state) => work(state.storage.sql));
}

// Tests share one named Station, so each starts from empty tables instead of relying on storage isolation.
// Eviction also drops the rate limits held in memory, as a wake from hibernation does, since user ids repeat across tests.
export async function resetStation(): Promise<void> {
  await inStation((sql) => {
    sql.exec("DELETE FROM message_recipients");
    sql.exec("DELETE FROM messages");
    sql.exec("DELETE FROM users");
    sql.exec("DELETE FROM daily_sends");
  });
  await evictDurableObject(stationStub());
}

type FrameType = ServerFrame["t"];
type FrameOf<K extends FrameType> = Extract<ServerFrame, { t: K }>;

const WAIT_MS = 2000;
const QUIET_MS = 300;

function deadline(ms: number): { expired: Promise<void>; passed: () => boolean; cancel: () => void } {
  let passed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      passed = true;
      resolve();
    }, ms);
  });
  return { expired, passed: () => passed, cancel: () => clearTimeout(timer) };
}

export class TestSocket {
  private readonly inbox: string[] = [];
  private notify: (() => void) | null = null;
  private closeCode: number | null = null;

  constructor(readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => {
      this.inbox.push(typeof event.data === "string" ? event.data : "<binary>");
      this.wake();
    });
    ws.addEventListener("close", (event) => {
      this.closeCode = event.code;
      this.wake();
    });
    ws.accept();
  }

  sendJson(frame: unknown): void {
    this.ws.send(JSON.stringify(frame));
  }

  frame<K extends FrameType>(
    type: K,
    match: (frame: FrameOf<K>) => boolean = () => true,
    timeoutMs = WAIT_MS,
  ): Promise<FrameOf<K>> {
    return this.take((raw) => {
      const frame = parseServerFrame(raw);
      if (frame === null || frame.t !== type) return null;
      const typed = frame as FrameOf<K>;
      return match(typed) ? typed : null;
    }, timeoutMs);
  }

  text(expected: string, timeoutMs = WAIT_MS): Promise<string> {
    return this.take((raw) => (raw === expected ? raw : null), timeoutMs);
  }

  async none(types: readonly FrameType[], timeoutMs = QUIET_MS): Promise<boolean> {
    try {
      await this.take((raw) => {
        const frame = parseServerFrame(raw);
        return frame !== null && types.includes(frame.t) ? frame : null;
      }, timeoutMs);
      return false;
    } catch {
      return true;
    }
  }

  async closed(timeoutMs = WAIT_MS): Promise<number> {
    const timer = deadline(timeoutMs);
    try {
      while (this.closeCode === null) {
        await Promise.race([new Promise<void>((resolve) => (this.notify = resolve)), timer.expired]);
        if (this.closeCode === null && timer.passed()) throw new Error("the socket did not close");
      }
      return this.closeCode;
    } finally {
      timer.cancel();
    }
  }

  async close(): Promise<void> {
    if (this.closeCode !== null) return;
    this.ws.close(1000, "done");
    await this.closed();
  }

  private async take<T>(pick: (raw: string) => T | null, timeoutMs: number): Promise<T> {
    const timer = deadline(timeoutMs);
    try {
      for (;;) {
        for (let raw = this.inbox.shift(); raw !== undefined; raw = this.inbox.shift()) {
          const picked = pick(raw);
          if (picked !== null) return picked;
        }
        if (timer.passed()) throw new Error(`no matching frame within ${timeoutMs} ms`);
        await Promise.race([new Promise<void>((resolve) => (this.notify = resolve)), timer.expired]);
      }
    } finally {
      timer.cancel();
    }
  }

  private wake(): void {
    const notify = this.notify;
    this.notify = null;
    notify?.();
  }
}

export async function upgrade(email: string, device?: string): Promise<Response> {
  const path = device === undefined ? "/ws" : `/ws?device=${encodeURIComponent(device)}`;
  return send(buildRequest(path, { upgrade: true, token: await token({ email }) }));
}

const opened: TestSocket[] = [];

export async function join(email: string, device?: string): Promise<TestSocket> {
  const response = await upgrade(email, device);
  if (response.webSocket === null) throw new Error(`the upgrade for ${email} answered ${response.status}`);
  const socket = new TestSocket(response.webSocket);
  opened.push(socket);
  return socket;
}

// Open sockets would count toward the next test's room, so every test closes what it opened.
export async function closeAll(): Promise<void> {
  await Promise.all(opened.splice(0).map((socket) => socket.close()));
}
