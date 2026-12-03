import { beforeEach, describe, expect, it } from "vitest";
import type { UserStatus, UsersResponse } from "../../src/shared/protocol";
import { findUserByEmail, isOnline, touchActivity, type UserRow } from "../../src/station/users";
import { addMember, api, inStation, inviteOnly, resetStation, signIn, type ApiReply } from "./helpers";

beforeEach(resetStation);

function requireUser(sql: SqlStorage, email: string): UserRow {
  const user = findUserByEmail(sql, email);
  if (user === null) throw new Error(`no row for ${email}`);
  return user;
}

describe("membership", () => {
  it("bootstraps an admin as an active member on first sign-in", async () => {
    expect(await api("you@example.com", "GET", "/api/me")).toEqual({
      status: 200,
      body: {
        user: {
          id: expect.any(Number),
          username: "you@example.com",
          callsign: null,
          status: "active",
          isAdmin: true,
          lastActiveAt: expect.any(Number),
          online: true,
          inRoom: 0,
        },
        onlineTimeoutMinutes: 10,
        roomHistoryMax: 200,
      },
    });
  });

  it("tells an authenticated stranger which email they used and creates no row", async () => {
    expect(await api("stranger@example.com", "GET", "/api/me")).toEqual({
      status: 403,
      body: { error: "not_member", username: "stranger@example.com" },
    });
    expect(await inStation((sql) => findUserByEmail(sql, "stranger@example.com"))).toBeNull();
  });

  it.each([
    { method: "PUT", path: "/api/me/callsign", body: { callsign: "N0CALL" } },
    { method: "POST", path: "/api/activity", body: undefined },
    { method: "GET", path: "/api/users", body: undefined },
    { method: "POST", path: "/api/users", body: { email: "friend@example.com" } },
    { method: "POST", path: "/api/users/1/remove", body: undefined },
  ])("refuses a stranger on $method $path", async ({ method, path, body }) => {
    expect(await api("stranger@example.com", method, path, body)).toEqual({
      status: 403,
      body: { error: "not_member" },
    });
  });

  it("invites an email and activates it on that member's first request of any route", async () => {
    const admin = await signIn("you@example.com");
    expect(await api("you@example.com", "POST", "/api/users", { email: " Friend@Example.com " })).toEqual({
      status: 201,
      body: {
        user: {
          id: expect.any(Number),
          username: "friend@example.com",
          callsign: null,
          status: "invited",
          isAdmin: false,
          lastActiveAt: null,
          online: false,
          inRoom: 0,
        },
        inviteLink: "https://cw.example.com/",
      },
    });
    expect(await inStation((sql) => requireUser(sql, "friend@example.com").invited_by)).toBe(admin.id);
    expect(await api("friend@example.com", "POST", "/api/activity")).toEqual({ status: 204, body: null });
    const row = await inStation((sql) => requireUser(sql, "friend@example.com"));
    expect(row.status).toBe("active");
    expect(row.joined_at).toEqual(expect.any(Number));
  });

  it.each([
    { name: "an invite from a non-admin", caller: "friend@example.com", body: { email: "stranger@example.com" }, reply: { status: 403, body: { error: "forbidden" } } },
    { name: "an invite with no email", caller: "you@example.com", body: {}, reply: { status: 400, body: { error: "invalid", field: "email" } } },
    { name: "an implausible email", caller: "you@example.com", body: { email: "not-an-email" }, reply: { status: 400, body: { error: "invalid", field: "email" } } },
    { name: "an email that is not a string", caller: "you@example.com", body: { email: 42 }, reply: { status: 400, body: { error: "invalid", field: "email" } } },
    { name: "an email that is already invited", caller: "you@example.com", body: { email: "stranger@example.com" }, reply: { status: 409, body: { error: "conflict", field: "email" } } },
    { name: "an email that is already active", caller: "you@example.com", body: { email: "dad@example.com" }, reply: { status: 409, body: { error: "conflict", field: "email" } } },
  ])("refuses $name", async ({ caller, body, reply }) => {
    await signIn("dad@example.com");
    await addMember("friend@example.com");
    await inviteOnly("stranger@example.com");
    expect(await api(caller, "POST", "/api/users", body)).toEqual(reply);
  });

  it("re-invites a removed member, keeping the callsign and recording the new inviter", async () => {
    const dad = await signIn("dad@example.com");
    const friend = await addMember("friend@example.com");
    await api("friend@example.com", "PUT", "/api/me/callsign", { callsign: "N1CALL" });
    await api("you@example.com", "POST", `/api/users/${friend.id}/remove`);
    expect(await api("dad@example.com", "POST", "/api/users", { email: "friend@example.com" })).toMatchObject({
      status: 201,
      body: { user: { id: friend.id, status: "invited", callsign: "N1CALL" } },
    });
    expect(await inStation((sql) => requireUser(sql, "friend@example.com").invited_by)).toBe(dad.id);
  });

  it("removes a member, who is then refused everywhere", async () => {
    const friend = await addMember("friend@example.com");
    expect(await api("you@example.com", "POST", `/api/users/${friend.id}/remove`)).toMatchObject({
      status: 200,
      body: { user: { id: friend.id, status: "removed", online: false, inRoom: 0 } },
    });
    expect(await api("friend@example.com", "GET", "/api/me")).toEqual({
      status: 403,
      body: { error: "not_member", username: "friend@example.com" },
    });
    expect(await api("friend@example.com", "POST", "/api/activity")).toEqual({
      status: 403,
      body: { error: "not_member" },
    });
  });

  it("cancels an invite when an invited member is removed", async () => {
    const stranger = await inviteOnly("stranger@example.com");
    await api("you@example.com", "POST", `/api/users/${stranger.id}/remove`);
    expect(await api("stranger@example.com", "GET", "/api/me")).toEqual({
      status: 403,
      body: { error: "not_member", username: "stranger@example.com" },
    });
  });

  it("keeps an admin email with a removed row out until an admin re-invites it", async () => {
    await signIn("dad@example.com");
    await inStation((sql) => sql.exec("UPDATE users SET status = 'removed' WHERE email = ?", "dad@example.com"));
    expect(await api("dad@example.com", "GET", "/api/me")).toEqual({
      status: 403,
      body: { error: "not_member", username: "dad@example.com" },
    });
    expect(await inStation((sql) => requireUser(sql, "dad@example.com").status)).toBe("removed");
  });

  it.each([
    { name: "a non-admin caller", caller: "friend@example.com", target: "dad", reply: { status: 403, body: { error: "forbidden" } } },
    { name: "an admin as the target", caller: "you@example.com", target: "dad", reply: { status: 403, body: { error: "forbidden" } } },
    { name: "an id with no user", caller: "you@example.com", target: "missing", reply: { status: 404, body: { error: "not_found" } } },
    { name: "a non-admin asking for an id with no user", caller: "friend@example.com", target: "missing", reply: { status: 403, body: { error: "forbidden" } } },
  ] as const)("refuses a removal by $name", async ({ caller, target, reply }) => {
    const dad = await signIn("dad@example.com");
    await addMember("friend@example.com");
    const id = target === "dad" ? dad.id : 999_999;
    expect(await api(caller, "POST", `/api/users/${id}/remove`)).toEqual(reply);
  });
});

describe("callsigns", () => {
  it("stores a callsign trimmed and uppercased, and accepts the member's own callsign again", async () => {
    await signIn("you@example.com");
    expect(await api("you@example.com", "PUT", "/api/me/callsign", { callsign: " n0call " })).toMatchObject({
      status: 200,
      body: { user: { username: "you@example.com", callsign: "N0CALL" } },
    });
    expect((await api("you@example.com", "PUT", "/api/me/callsign", { callsign: "N0CALL" })).status).toBe(200);
  });

  it.each([
    { name: "too short", body: { callsign: "AB" } },
    { name: "too long", body: { callsign: "N0CALLN0CAL" } },
    { name: "using a disallowed character", body: { callsign: "N0-CALL" } },
    { name: "missing", body: {} },
    { name: "not a string", body: { callsign: 1234 } },
  ])("refuses a callsign that is $name", async ({ body }) => {
    expect(await api("you@example.com", "PUT", "/api/me/callsign", body)).toEqual({
      status: 400,
      body: { error: "invalid", field: "callsign" },
    });
  });

  it.each([
    { name: "an active", removeHolder: false },
    { name: "a removed", removeHolder: true },
  ])("refuses a callsign held by $name member", async ({ removeHolder }) => {
    await signIn("dad@example.com");
    const friend = await addMember("friend@example.com");
    await api("friend@example.com", "PUT", "/api/me/callsign", { callsign: "N1CALL" });
    if (removeHolder) await api("you@example.com", "POST", `/api/users/${friend.id}/remove`);
    expect(await api("dad@example.com", "PUT", "/api/me/callsign", { callsign: " n1call " })).toEqual({
      status: 409,
      body: { error: "conflict", field: "callsign" },
    });
  });
});

describe("member list", () => {
  it("shows active members to a member and every row to an admin", async () => {
    await signIn("you@example.com");
    await signIn("dad@example.com");
    await addMember("friend@example.com");
    await inviteOnly("stranger@example.com");
    const summary = (reply: ApiReply) =>
      (reply.body as UsersResponse).users.map((user) => [user.username, user.status, user.isAdmin, user.online]);
    expect(summary(await api("friend@example.com", "GET", "/api/users"))).toEqual([
      ["you@example.com", "active", true, true],
      ["dad@example.com", "active", true, true],
      ["friend@example.com", "active", false, true],
    ]);
    expect(summary(await api("you@example.com", "GET", "/api/users"))).toEqual([
      ["you@example.com", "active", true, true],
      ["dad@example.com", "active", true, true],
      ["friend@example.com", "active", false, true],
      ["stranger@example.com", "invited", false, false],
    ]);
  });

  it("hides removed members from a member and shows them to an admin", async () => {
    await signIn("you@example.com");
    const friend = await addMember("friend@example.com");
    await addMember("other@example.com");
    await api("you@example.com", "POST", `/api/users/${friend.id}/remove`);
    const names = (reply: ApiReply) => (reply.body as UsersResponse).users.map((user) => user.username);
    expect(names(await api("other@example.com", "GET", "/api/users"))).toEqual([
      "you@example.com",
      "other@example.com",
    ]);
    expect(names(await api("you@example.com", "GET", "/api/users"))).toEqual([
      "you@example.com",
      "friend@example.com",
      "other@example.com",
    ]);
  });
});

describe("activity and online state", () => {
  it.each([
    { name: "one second inside 10 minutes", agoMs: 10 * 60_000 - 1_000, online: true },
    { name: "one second past 10 minutes", agoMs: 10 * 60_000 + 1_000, online: false },
  ])("reports a member last active $name as online: $online", async ({ agoMs, online }) => {
    await signIn("you@example.com");
    await addMember("friend@example.com");
    await inStation((sql) =>
      sql.exec("UPDATE users SET last_active_at = ? WHERE email = ?", Date.now() - agoMs, "friend@example.com"),
    );
    const listed = (await api("you@example.com", "GET", "/api/users")).body as UsersResponse;
    expect(listed.users.find((user) => user.username === "friend@example.com")?.online).toBe(online);
  });

  it.each([
    { name: "never recorded", stored: null, expected: 100_000 },
    { name: "30 seconds old", stored: 70_000, expected: 70_000 },
    { name: "exactly 60 seconds old", stored: 40_000, expected: 40_000 },
    { name: "61 seconds old", stored: 39_000, expected: 100_000 },
  ])("at time 100000 with a stored value $name, keeps last_active_at at $expected", async ({ stored, expected }) => {
    const written = await inStation((sql) => {
      sql.exec(
        "INSERT INTO users (email, status, created_at, last_active_at) VALUES (?, 'active', 0, ?)",
        "friend@example.com",
        stored,
      );
      touchActivity(sql, requireUser(sql, "friend@example.com"), 100_000);
      return requireUser(sql, "friend@example.com").last_active_at;
    });
    expect(written).toBe(expected);
  });

  const TIMEOUT = 600_000;
  const NOW = 1_000_000;

  function row(status: UserStatus, lastActiveAt: number | null): UserRow {
    return {
      id: 1, email: "friend@example.com", callsign: null, status,
      invited_by: null, created_at: 0, joined_at: null, last_active_at: lastActiveAt,
    };
  }

  it.each([
    { name: "active one millisecond inside the timeout", status: "active", lastActiveAt: NOW - TIMEOUT + 1, inRoom: 0, online: true },
    { name: "active at exactly the timeout", status: "active", lastActiveAt: NOW - TIMEOUT, inRoom: 0, online: false },
    { name: "active and never seen", status: "active", lastActiveAt: null, inRoom: 0, online: false },
    { name: "active, stale, but in the room", status: "active", lastActiveAt: NOW - 2 * TIMEOUT, inRoom: 1, online: true },
    { name: "invited and seen this moment", status: "invited", lastActiveAt: NOW, inRoom: 0, online: false },
    { name: "removed with a socket count", status: "removed", lastActiveAt: NOW, inRoom: 1, online: false },
  ] as const)("treats a member who is $name as online: $online", ({ status, lastActiveAt, inRoom, online }) => {
    expect(isOnline(row(status, lastActiveAt), inRoom, NOW, TIMEOUT)).toBe(online);
  });
});
