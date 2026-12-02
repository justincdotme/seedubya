import type { JWTVerifyGetKey } from "jose";
import type { ErrorCode } from "../shared/protocol";
import { normalizeEmail } from "../shared/validation";
import type { StationApi } from "../station/station";
import { authenticate } from "./auth";
import { VERIFIED_EMAIL_HEADER, withSecurityHeaders } from "./headers";
import { isOrigin, isOriginList, originAllowed } from "./origin";
import { apiError, json, routeApi } from "./router";

export type KeysFor = (teamDomain: string) => JWTVerifyGetKey;

const READ_METHODS = new Set(["GET", "HEAD"]);

export function createWorker(keysFor: KeysFor): ExportedHandler<Env> {
  return {
    async fetch(incoming, env) {
      const request = new Request(incoming);
      request.headers.delete(VERIFIED_EMAIL_HEADER);
      const response = await handle(request, env, keysFor);
      return response.webSocket === null ? withSecurityHeaders(response) : response;
    },
  };
}

async function handle(request: Request, env: Env, keysFor: KeysFor): Promise<Response> {
  if (!configured(env)) return refuse(403, "unauthenticated");
  const email = await authenticate(
    request,
    { teamDomain: env.TEAM_DOMAIN, aud: env.POLICY_AUD },
    keysFor(env.TEAM_DOMAIN),
  );
  if (email === null) return refuse(403, "unauthenticated");
  const url = new URL(request.url);
  if (url.pathname === "/ws") return upgrade(request, env, email);
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    if (!READ_METHODS.has(request.method) && !originAllowed(request, env.APP_ORIGINS)) {
      return refuse(403, "bad_origin");
    }
    return routeApi(request, url, email, station(env));
  }
  return env.ASSETS.fetch(request);
}

async function upgrade(request: Request, env: Env, email: string): Promise<Response> {
  if (!originAllowed(request, env.APP_ORIGINS)) return refuse(403, "bad_origin");
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
  request.headers.set(VERIFIED_EMAIL_HEADER, email);
  return env.STATION.getByName("station").fetch(request);
}

function station(env: Env): StationApi {
  // The stub wraps each RPC return type in the runtime's Rpc helpers, which tsc cannot match to StationApi.
  // Station implements StationApi, so the shapes agree.
  return env.STATION.getByName("station") as unknown as StationApi;
}

function configured(env: Env): boolean {
  return (
    matches(env.APP_ORIGINS, isOriginList) &&
    matches(env.TEAM_DOMAIN, isOrigin) &&
    matches(env.POLICY_AUD, (aud) => /^\S+$/.test(aud)) &&
    matches(env.ADMIN_EMAILS, isAdminList) &&
    matches(env.ONLINE_TIMEOUT_MINUTES, isCount) &&
    matches(env.ROOM_HISTORY_MAX, isCount)
  );
}

// A missing binding arrives as undefined even though Env declares every setting a string.
function matches(value: unknown, rule: (text: string) => boolean): boolean {
  return typeof value === "string" && rule(value);
}

// parseAdmins drops entries it cannot read, so a typo would otherwise leave the app with no admin.
function isAdminList(adminEmails: string): boolean {
  return adminEmails.split(",").every((entry) => normalizeEmail(entry) !== null);
}

function isCount(value: string): boolean {
  return /^[1-9]\d{0,5}$/.test(value);
}

function refuse(status: number, error: ErrorCode): Response {
  return json(apiError(status, error));
}
