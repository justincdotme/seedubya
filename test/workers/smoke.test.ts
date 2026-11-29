import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("workers project", () => {
  it("receives the test bindings, not values from any .env file", () => {
    expect({
      APP_ORIGINS: env.APP_ORIGINS,
      TEAM_DOMAIN: env.TEAM_DOMAIN,
      POLICY_AUD: env.POLICY_AUD,
      ADMIN_EMAILS: env.ADMIN_EMAILS,
      ONLINE_TIMEOUT_MINUTES: env.ONLINE_TIMEOUT_MINUTES,
      ROOM_HISTORY_MAX: env.ROOM_HISTORY_MAX,
    }).toEqual({
      APP_ORIGINS: "https://cw.example.com",
      TEAM_DOMAIN: "https://access.example.com",
      POLICY_AUD: "test-aud",
      ADMIN_EMAILS: "you@example.com,dad@example.com",
      ONLINE_TIMEOUT_MINUTES: "10",
      ROOM_HISTORY_MAX: "200",
    });
    expect(env.STATION).toBeDefined();
  });

  it.each([
    { name: "an asset path", path: "/" },
    { name: "an API path", path: "/api/me" },
    { name: "the socket path", path: "/ws" },
  ])("refuses $name with 403", async ({ path }) => {
    const response = await exports.default.fetch(new Request(`https://cw.example.com${path}`));
    expect(response.status).toBe(403);
  });
});
