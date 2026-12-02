import { describe, expect, it } from "vitest";
import {
  buildRequest,
  fakeAssets,
  fakeStation,
  send,
  token,
  type RequestOptions,
} from "./helpers";

const EMAIL = "you@example.com";

type Fakes = { assets: ReturnType<typeof fakeAssets>; station: ReturnType<typeof fakeStation> };

function fakes(): Fakes {
  return { assets: fakeAssets(), station: fakeStation() };
}

function dispatch(path: string, options: RequestOptions, f: Fakes, overrides: Partial<Env> = {}): Promise<Response> {
  return send(buildRequest(path, options), { ASSETS: f.assets.binding, STATION: f.station.binding, ...overrides });
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

const refusals: Array<{ why: string; credentials: () => Promise<RequestOptions> }> = [
  { why: "no token", credentials: async () => ({}) },
  { why: "a token signed by an unknown key", credentials: async () => ({ token: await token({ signer: "stranger" }) }) },
  { why: "the wrong audience", credentials: async () => ({ token: await token({ audience: "other-aud" }) }) },
  { why: "the wrong issuer", credentials: async () => ({ token: await token({ issuer: "https://other.example.com" }) }) },
  { why: "an expired token", credentials: async () => ({ token: await token({ expiresAt: nowSeconds() - 30 }) }) },
  { why: "a token with no expiry", credentials: async () => ({ token: await token({ expiresAt: null }) }) },
  { why: "a token without an email", credentials: async () => ({ token: await token({ email: null }) }) },
];

const targets: Array<{ where: string; path: string; extra: RequestOptions }> = [
  { where: "an asset path", path: "/", extra: {} },
  { where: "an API path", path: "/api/me", extra: {} },
  { where: "the WebSocket path", path: "/ws", extra: { upgrade: true } },
];

const sources: Array<{ source: string; credentials: () => Promise<RequestOptions> }> = [
  { source: "the header", credentials: async () => ({ token: await token() }) },
  { source: "the cookie", credentials: async () => ({ cookie: `theme=dark; CF_Authorization=${await token()}` }) },
];

describe("authentication", () => {
  it.each(refusals.flatMap((refusal) => targets.map((target) => ({ ...refusal, ...target }))))(
    "refuses $why on $where",
    async ({ credentials, path, extra }) => {
      const f = fakes();
      const response = await dispatch(path, { ...(await credentials()), ...extra }, f);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "unauthenticated" });
      expect(f.assets.seen).toEqual([]);
      expect(f.station.calls).toEqual([]);
      expect(f.station.forwarded).toEqual([]);
    },
  );

  it.each(sources)("accepts a valid token from $source on an asset path", async ({ credentials }) => {
    const f = fakes();
    const response = await dispatch("/", await credentials(), f);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("asset /");
  });

  it.each(sources)("accepts a valid token from $source on an API path", async ({ credentials }) => {
    const f = fakes();
    await dispatch("/api/me", await credentials(), f);
    expect(f.station.calls).toEqual([{ method: "me", args: [EMAIL] }]);
  });

  it.each(sources)("accepts a valid token from $source on the WebSocket path", async ({ credentials }) => {
    const f = fakes();
    await dispatch("/ws", { ...(await credentials()), upgrade: true }, f);
    expect(f.station.forwarded.map((request) => request.headers.get("X-Verified-Email"))).toEqual([EMAIL]);
  });

  it.each([
    { name: "APP_ORIGINS", value: "" },
    { name: "APP_ORIGINS", value: "," },
    { name: "APP_ORIGINS", value: " , " },
    { name: "APP_ORIGINS", value: "https://cw.example.com/" },
    { name: "APP_ORIGINS", value: "cw.example.com" },
    { name: "APP_ORIGINS", value: "https://cw.example.com/path" },
    { name: "APP_ORIGINS", value: "https://cw.example.com,,http://localhost:8788" },
    { name: "APP_ORIGINS", value: "https://cw.example.com," },
    { name: "TEAM_DOMAIN", value: "" },
    { name: "TEAM_DOMAIN", value: "not a url" },
    { name: "TEAM_DOMAIN", value: "https://access.example.com/" },
    { name: "TEAM_DOMAIN", value: "https://access.example.com/path" },
    { name: "POLICY_AUD", value: "" },
    { name: "POLICY_AUD", value: "test aud" },
    { name: "ADMIN_EMAILS", value: "" },
    { name: "ADMIN_EMAILS", value: "not-an-email" },
    { name: "ADMIN_EMAILS", value: "you@example.com,not-an-email" },
    { name: "ADMIN_EMAILS", value: "you@example.com," },
    { name: "ONLINE_TIMEOUT_MINUTES", value: "" },
    { name: "ONLINE_TIMEOUT_MINUTES", value: "ten" },
    { name: "ROOM_HISTORY_MAX", value: undefined },
    { name: "ROOM_HISTORY_MAX", value: "" },
    { name: "ROOM_HISTORY_MAX", value: "two hundred" },
    { name: "ROOM_HISTORY_MAX", value: "0" },
    { name: "ROOM_HISTORY_MAX", value: "-200" },
    { name: "ROOM_HISTORY_MAX", value: "200.5" },
    { name: "ROOM_HISTORY_MAX", value: " 200" },
  ] as const)("refuses a valid token when $name is '$value'", async ({ name, value }) => {
    const f = fakes();
    const response = await dispatch("/", { token: await token() }, f, { [name]: value } as Partial<Env>);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
    expect(f.assets.seen).toEqual([]);
  });

  it("accepts a write under several spaced origins and the local development team domain", async () => {
    const f = fakes();
    const teamDomain = "http://127.0.0.1:8788";
    const overrides = { APP_ORIGINS: "http://localhost:8788, https://cw.example.com", TEAM_DOMAIN: teamDomain };
    const response = await dispatch("/api/activity", { method: "POST", token: await token({ issuer: teamDomain }) }, f, overrides);
    expect(response.status).toBe(200);
    expect(f.station.calls).toEqual([{ method: "activity", args: [EMAIL] }]);
  });
});

describe("responses", () => {
  it.each([
    { name: "an asset", path: "/", credentials: async () => ({ token: await token() }), status: 200 },
    { name: "a refusal", path: "/api/me", credentials: async () => ({}), status: 403 },
    { name: "an API JSON response", path: "/api/me", credentials: async () => ({ token: await token() }), status: 200 },
  ])("carry the security headers on $name", async ({ path, credentials, status }) => {
    const response = await dispatch(path, await credentials(), fakes());
    expect(response.status).toBe(status);
    const names = ["Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy"];
    expect(Object.fromEntries(names.map((name) => [name, response.headers.get(name)]))).toEqual({
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
  });

  it("never pass an inbound X-Verified-Email header to the assets", async () => {
    const f = fakes();
    await dispatch("/", { token: await token(), headers: { "X-Verified-Email": "dad@example.com" } }, f);
    expect(f.assets.seen.map((request) => request.headers.get("X-Verified-Email"))).toEqual([null]);
  });
});

describe("origin check", () => {
  it.each([
    { name: "a POST with no Origin", method: "POST", path: "/api/activity", origin: null, upgrade: false },
    { name: "a POST from an unknown Origin", method: "POST", path: "/api/activity", origin: "https://other.example.com", upgrade: false },
    { name: "a PUT with no Origin", method: "PUT", path: "/api/me/callsign", origin: null, upgrade: false },
    { name: "an upgrade with no Origin", method: "GET", path: "/ws", origin: null, upgrade: true },
    { name: "an upgrade from an unknown Origin", method: "GET", path: "/ws", origin: "https://other.example.com", upgrade: true },
  ])("refuses $name with bad_origin", async ({ method, path, origin, upgrade }) => {
    const f = fakes();
    const response = await dispatch(path, { method, origin, upgrade, token: await token() }, f);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "bad_origin" });
    expect(f.station.calls).toEqual([]);
    expect(f.station.forwarded).toEqual([]);
  });

  it("lets a read through without an Origin", async () => {
    const f = fakes();
    const response = await dispatch("/api/users", { origin: null, token: await token() }, f);
    expect(response.status).toBe(200);
    expect(f.station.calls).toEqual([{ method: "listUsers", args: [EMAIL] }]);
  });
});

describe("API routing", () => {
  it.each([
    { route: "GET /api/me", method: "GET", path: "/api/me", body: undefined, call: { method: "me", args: [EMAIL] } },
    {
      route: "PUT /api/me/callsign", method: "PUT", path: "/api/me/callsign", body: { callsign: "N0CALL" },
      call: { method: "setCallsign", args: [EMAIL, { callsign: "N0CALL" }] },
    },
    { route: "POST /api/activity", method: "POST", path: "/api/activity", body: undefined, call: { method: "activity", args: [EMAIL] } },
    { route: "GET /api/users", method: "GET", path: "/api/users", body: undefined, call: { method: "listUsers", args: [EMAIL] } },
    {
      route: "POST /api/users", method: "POST", path: "/api/users", body: { email: "friend@example.com" },
      call: { method: "invite", args: [EMAIL, { email: "friend@example.com" }] },
    },
    { route: "POST /api/users/7/remove", method: "POST", path: "/api/users/7/remove", body: undefined, call: { method: "removeUser", args: [EMAIL, 7] } },
    { route: "GET /api/messages?box=inbox", method: "GET", path: "/api/messages?box=inbox", body: undefined, call: { method: "listMessages", args: [EMAIL, "inbox", null] } },
    {
      route: "GET /api/messages?box=sent&before=12", method: "GET", path: "/api/messages?box=sent&before=12", body: undefined,
      call: { method: "listMessages", args: [EMAIL, "sent", 12] },
    },
    { route: "GET /api/messages", method: "GET", path: "/api/messages", body: undefined, call: { method: "listMessages", args: [EMAIL, null, null] } },
    {
      route: "POST /api/messages", method: "POST", path: "/api/messages", body: { to: 9, code: "...-.-", text: null, device: null },
      call: { method: "sendDirect", args: [EMAIL, { to: 9, code: "...-.-", text: null, device: null }] },
    },
    { route: "POST /api/messages/41/open", method: "POST", path: "/api/messages/41/open", body: undefined, call: { method: "openMessage", args: [EMAIL, 41] } },
    { route: "POST /api/messages/41/unmask", method: "POST", path: "/api/messages/41/unmask", body: undefined, call: { method: "unmask", args: [EMAIL, 41] } },
  ])("sends $route to the matching Station method", async ({ method, path, body, call }) => {
    const f = fakes();
    const response = await dispatch(path, { method, body, token: await token() }, f);
    expect(f.station.calls).toEqual([call]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ method: call.method });
  });

  it.each([
    { name: "hex", before: "0x10" },
    { name: "exponent", before: "1e3" },
    { name: "surrounding spaces", before: "%2012%20" },
    { name: "a plus sign", before: "%2B12" },
    { name: "a decimal point", before: "12.0" },
  ])("hands the Station a NaN cursor for a before value with $name", async ({ before }) => {
    const f = fakes();
    await dispatch(`/api/messages?box=inbox&before=${before}`, { token: await token() }, f);
    expect(f.station.calls).toEqual([{ method: "listMessages", args: [EMAIL, "inbox", Number.NaN] }]);
  });

  it("passes a body that is not JSON to the Station as undefined", async () => {
    const f = fakes();
    await dispatch("/api/me/callsign", { method: "PUT", rawBody: "{not json", token: await token() }, f);
    expect(f.station.calls).toEqual([{ method: "setCallsign", args: [EMAIL, undefined] }]);
  });

  it.each([
    { name: "an unknown path", method: "GET", path: "/api/nope" },
    { name: "a known path with the wrong method", method: "DELETE", path: "/api/me" },
    { name: "an id that is not a number", method: "POST", path: "/api/messages/abc/open" },
  ])("answers $name with 404 not_found", async ({ method, path }) => {
    const f = fakes();
    const response = await dispatch(path, { method, token: await token() }, f);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    expect(f.station.calls).toEqual([]);
  });
});

describe("WebSocket path", () => {
  it("answers a request without Upgrade: websocket with 426", async () => {
    const f = fakes();
    const response = await dispatch("/ws", { token: await token() }, f);
    expect(response.status).toBe(426);
    expect(f.station.forwarded).toEqual([]);
  });

  it.each([
    { name: "the verified email", email: "you@example.com", forged: undefined },
    { name: "the email trimmed and lowercased", email: " You@Example.com ", forged: undefined },
    { name: "the verified email in place of a forged header", email: "you@example.com", forged: "dad@example.com" },
  ])("forwards an upgrade to the Station with $name", async ({ email, forged }) => {
    const f = fakes();
    const headers: Record<string, string> = forged === undefined ? {} : { "X-Verified-Email": forged };
    await dispatch("/ws", { upgrade: true, headers, token: await token({ email }) }, f);
    expect(f.station.forwarded.map((request) => request.headers.get("X-Verified-Email"))).toEqual([EMAIL]);
  });
});
