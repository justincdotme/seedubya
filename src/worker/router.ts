import type { ErrorCode } from "../shared/protocol";
import type { StationApi } from "../station/station";

export type ApiResult = { status: number; body: unknown };

type RouteContext = { station: StationApi; email: string; request: Request; url: URL; id: number };
type Route = { method: string; path: RegExp; handle: (context: RouteContext) => Promise<ApiResult> };

const ROUTES: readonly Route[] = [
  { method: "GET", path: /^\/api\/me$/, handle: ({ station, email }) => station.me(email) },
  {
    method: "PUT",
    path: /^\/api\/me\/callsign$/,
    handle: async ({ station, email, request }) => station.setCallsign(email, await readBody(request)),
  },
  { method: "POST", path: /^\/api\/activity$/, handle: ({ station, email }) => station.activity(email) },
  { method: "GET", path: /^\/api\/users$/, handle: ({ station, email }) => station.listUsers(email) },
  {
    method: "POST",
    path: /^\/api\/users$/,
    handle: async ({ station, email, request }) => station.invite(email, await readBody(request)),
  },
  {
    method: "POST",
    path: /^\/api\/users\/(\d{1,15})\/remove$/,
    handle: ({ station, email, id }) => station.removeUser(email, id),
  },
  {
    method: "GET",
    path: /^\/api\/messages$/,
    handle: ({ station, email, url }) => station.listMessages(email, url.searchParams.get("box"), beforeParam(url)),
  },
  {
    method: "POST",
    path: /^\/api\/messages$/,
    handle: async ({ station, email, request }) => station.sendDirect(email, await readBody(request)),
  },
  {
    method: "POST",
    path: /^\/api\/messages\/(\d{1,15})\/open$/,
    handle: ({ station, email, id }) => station.openMessage(email, id),
  },
  {
    method: "POST",
    path: /^\/api\/messages\/(\d{1,15})\/unmask$/,
    handle: ({ station, email, id }) => station.unmask(email, id),
  },
];

export function json(result: ApiResult): Response {
  if (result.body === null) return new Response(null, { status: result.status });
  return Response.json(result.body, { status: result.status });
}

export function apiError(
  status: number,
  error: ErrorCode,
  detail: { field?: string; username?: string } = {},
): ApiResult {
  return { status, body: { error, ...detail } };
}

export async function routeApi(request: Request, url: URL, email: string, station: StationApi): Promise<Response> {
  for (const route of ROUTES) {
    const match = route.path.exec(url.pathname);
    if (match === null || request.method !== route.method) continue;
    return json(await route.handle({ station, email, request, url, id: Number(match[1]) }));
  }
  return json(apiError(404, "not_found"));
}

async function readBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

// Only digit strings convert, since Number() also accepts hex, exponents, signs and padding.
// The Station validates the number, so a malformed value (NaN) is refused after the membership check.
function beforeParam(url: URL): number | null {
  const raw = url.searchParams.get("before");
  if (raw === null) return null;
  return /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
}
