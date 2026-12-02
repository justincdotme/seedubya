import { describe, expect, it, vi } from "vitest";
import { createApi, type Api } from "../../../src/client/net/api";
import { parseBody, type RawResponse, type Transport } from "../../../src/client/net/transport";
import type { SendDirectBody } from "../../../src/shared/protocol";

type Call = [method: string, path: string, body: unknown];

function setup(reply: RawResponse | (() => RawResponse) = { status: 200, body: {} }) {
  const calls: Call[] = [];
  const transport: Transport = {
    request: async (method, path, body) => {
      calls.push([method, path, body]);
      return typeof reply === "function" ? reply() : reply;
    },
    connect: () => {
      throw new Error("not used");
    },
  };
  const hooks = { onExpired: vi.fn(), onNotMember: vi.fn(), onContact: vi.fn() };
  return { api: createApi(transport, hooks), calls, hooks };
}

const BODY: SendDirectBody = { to: 9, code: ".... .. / ...-.-", text: "HI <SK>", device: "Phone", tx: "k3f9a1b2c4d5" };

describe("parseBody", () => {
  it.each<[string, string, unknown]>([
    ["an empty body", "", null],
    ["a blank body", "  \n", null],
    ["an HTML page", "<!doctype html><title>Sign in</title>", null],
    ["truncated JSON", '{"user":', null],
    ["a JSON object", '{"user":{"id":7}}', { user: { id: 7 } }],
  ])("reads %s", (_name, text, expected) => {
    expect(parseBody(text)).toEqual(expected);
  });
});

describe("createApi", () => {
  it.each<[string, (api: Api) => Promise<unknown>, string, string, unknown]>([
    ["me", (api) => api.me(), "GET", "/api/me", undefined],
    ["setCallsign", (api) => api.setCallsign("N0CALL"), "PUT", "/api/me/callsign", { callsign: "N0CALL" }],
    ["users", (api) => api.users(), "GET", "/api/users", undefined],
    ["invite", (api) => api.invite("friend@example.com"), "POST", "/api/users", { email: "friend@example.com" }],
    ["remove", (api) => api.remove(9), "POST", "/api/users/9/remove", undefined],
    ["inbox", (api) => api.inbox(), "GET", "/api/messages?box=inbox", undefined],
    ["inbox before an id", (api) => api.inbox(412), "GET", "/api/messages?box=inbox&before=412", undefined],
    ["sent", (api) => api.sent(), "GET", "/api/messages?box=sent", undefined],
    ["sent before an id", (api) => api.sent(412), "GET", "/api/messages?box=sent&before=412", undefined],
    ["room", (api) => api.room(), "GET", "/api/messages?box=room", undefined],
    ["room before an id", (api) => api.room(412), "GET", "/api/messages?box=room&before=412", undefined],
    ["send", (api) => api.send(BODY), "POST", "/api/messages", BODY],
    ["open", (api) => api.open(412), "POST", "/api/messages/412/open", undefined],
    ["unmask", (api) => api.unmask(412), "POST", "/api/messages/412/unmask", undefined],
  ])("sends %s to the right route", async (_name, run, method, path, body) => {
    const { api, calls } = setup();
    await run(api);
    expect(calls).toEqual([[method, path, body]]);
  });

  it("sends the activity call with no body and accepts its empty 204", async () => {
    const { api, calls, hooks } = setup({ status: 204, body: null });
    expect(await api.activity()).toEqual({ ok: true, status: 204, body: null });
    expect(calls).toEqual([["POST", "/api/activity", undefined]]);
    expect(hooks.onContact).toHaveBeenCalledTimes(1);
  });

  it("returns the body of a success and records the contact", async () => {
    const { api, hooks } = setup({ status: 200, body: { users: [] } });
    expect(await api.users()).toEqual({ ok: true, status: 200, body: { users: [] } });
    expect(hooks.onContact).toHaveBeenCalledTimes(1);
  });

  it.each<[string, RawResponse, unknown]>([
    ["a failed request", { failed: true }, { ok: false, status: 0, error: "network" }],
    ["a success with no readable body", { status: 200, body: null }, { ok: false, status: 200, error: "network" }],
    ["a server error with no readable body", { status: 500, body: null }, { ok: false, status: 500, error: "network" }],
    ["an unknown error code", { status: 400, body: { error: "weird" } }, { ok: false, status: 400, error: "network" }],
    ["a conflict with its field", { status: 409, body: { error: "conflict", field: "callsign" } }, { ok: false, status: 409, error: "conflict", field: "callsign" }],
  ])("reports %s as a value without recording contact", async (_name, reply, expected) => {
    const { api, hooks } = setup(reply);
    expect(await api.setCallsign("N0CALL")).toEqual(expected);
    expect(hooks.onContact).not.toHaveBeenCalled();
    expect(hooks.onExpired).not.toHaveBeenCalled();
  });

  it.each<[string, { status: number; body: unknown }]>([
    ["any 401", { status: 401, body: null }],
    ["a 403 unauthenticated", { status: 403, body: { error: "unauthenticated" } }],
  ])("treats %s as an expired session and sends nothing after it", async (_name, reply) => {
    const { api, calls, hooks } = setup(reply);
    const [first, second] = await Promise.all([api.me(), api.users()]);
    expect(first).toEqual({ ok: false, status: reply.status, error: "expired" });
    expect(second).toEqual({ ok: false, status: reply.status, error: "expired" });
    expect(hooks.onExpired).toHaveBeenCalledTimes(1);
    expect(await api.inbox()).toEqual({ ok: false, status: 0, error: "expired" });
    expect(calls).toHaveLength(2);
    expect(hooks.onExpired).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Record<string, string>, string | null]>([
    ["with the username /api/me reports", { error: "not_member", username: "stranger@example.com" }, "stranger@example.com"],
    ["from a route that sends no username", { error: "not_member" }, null],
  ])("treats a 403 not_member %s as the end of membership and sends nothing after it", async (_name, body, username) => {
    const { api, calls, hooks } = setup({ status: 403, body });
    const [first, second] = await Promise.all([api.me(), api.users()]);
    expect(first).toEqual({ ok: false, status: 403, ...body });
    expect(second).toEqual({ ok: false, status: 403, ...body });
    expect(hooks.onNotMember).toHaveBeenCalledTimes(1);
    expect(hooks.onNotMember).toHaveBeenCalledWith(username);
    expect(await api.inbox()).toEqual({ ok: false, status: 0, error: "not_member" });
    expect(calls).toHaveLength(2);
    expect(hooks.onNotMember).toHaveBeenCalledTimes(1);
    expect(hooks.onExpired).not.toHaveBeenCalled();
  });

  it("reports only the first of an expiry and a not_member that answer together", async () => {
    const replies: RawResponse[] = [{ status: 401, body: null }, { status: 403, body: { error: "not_member" } }];
    const { api, hooks } = setup(() => replies.shift() ?? { failed: true });
    await Promise.all([api.me(), api.users()]);
    expect(hooks.onExpired).toHaveBeenCalledTimes(1);
    expect(hooks.onNotMember).not.toHaveBeenCalled();
    expect(await api.inbox()).toEqual({ ok: false, status: 0, error: "expired" });
  });

  it("keeps sending after a 403 that is not about the session", async () => {
    const { api, calls, hooks } = setup({ status: 403, body: { error: "forbidden" } });
    await api.invite("friend@example.com");
    await api.invite("friend@example.com");
    expect(calls).toHaveLength(2);
    expect(hooks.onExpired).not.toHaveBeenCalled();
    expect(hooks.onNotMember).not.toHaveBeenCalled();
  });
});
