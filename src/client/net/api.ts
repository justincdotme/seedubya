import type {
  ErrorCode,
  InviteResponse,
  MeResponse,
  MessageDto,
  MessageListResponse,
  SendDirectBody,
  SummaryListResponse,
  UserDto,
  UsersResponse,
} from "../../shared/protocol";
import type { Transport } from "./transport";

export type ApiFailure = {
  ok: false;
  status: number;
  error: ErrorCode | "network" | "expired";
  field?: string;
  username?: string;
};
export type ApiResult<T> = { ok: true; status: number; body: T } | ApiFailure;
export type Api = {
  me(): Promise<ApiResult<MeResponse>>;
  setCallsign(callsign: string): Promise<ApiResult<{ user: UserDto }>>;
  activity(): Promise<ApiResult<null>>;
  users(): Promise<ApiResult<UsersResponse>>;
  invite(email: string): Promise<ApiResult<InviteResponse>>;
  remove(id: number): Promise<ApiResult<{ user: UserDto }>>;
  inbox(before?: number): Promise<ApiResult<SummaryListResponse>>;
  sent(before?: number): Promise<ApiResult<MessageListResponse>>;
  room(before?: number): Promise<ApiResult<MessageListResponse>>;
  send(body: SendDirectBody): Promise<ApiResult<{ message: MessageDto }>>;
  open(id: number): Promise<ApiResult<{ message: MessageDto }>>;
  unmask(id: number): Promise<ApiResult<{ firstUnmaskedAt: number }>>;
};

// A Record keyed by the union makes the compiler flag a code added to the protocol but missing here.
const ERROR_CODES: Record<ErrorCode, true> = {
  unauthenticated: true,
  bad_origin: true,
  not_member: true,
  forbidden: true,
  not_found: true,
  invalid: true,
  conflict: true,
  room_full: true,
};

type ErrorBody = { error: ErrorCode; field?: string; username?: string };

function errorBody(body: unknown): ErrorBody | null {
  if (typeof body !== "object" || body === null) return null;
  const { error, field, username } = body as Record<string, unknown>;
  if (typeof error !== "string" || !Object.prototype.hasOwnProperty.call(ERROR_CODES, error)) return null;
  const parsed: ErrorBody = { error: error as ErrorCode };
  if (typeof field === "string") parsed.field = field;
  if (typeof username === "string") parsed.username = username;
  return parsed;
}

function listPath(box: "inbox" | "sent" | "room", before?: number): string {
  return `/api/messages?box=${box}${before === undefined ? "" : `&before=${before}`}`;
}

export function createApi(
  transport: Transport,
  hooks: { onExpired(): void; onNotMember(username: string | null): void; onContact(): void },
): Api {
  let ended: "expired" | "not_member" | null = null;

  async function call<T>(method: string, path: string, body?: unknown, emptyBody = false): Promise<ApiResult<T>> {
    if (ended !== null) return { ok: false, status: 0, error: ended };
    const raw = await transport.request(method, path, body);
    if ("failed" in raw) return { ok: false, status: 0, error: "network" };
    const failure = errorBody(raw.body);
    if (raw.status === 401 || (raw.status === 403 && failure?.error === "unauthenticated")) {
      if (ended === null) {
        ended = "expired";
        hooks.onExpired();
      }
      return { ok: false, status: raw.status, error: "expired" };
    }
    // Only /api/me names the address, so a refusal from any other route reports no username.
    if (raw.status === 403 && failure?.error === "not_member") {
      if (ended === null) {
        ended = "not_member";
        hooks.onNotMember(failure.username ?? null);
      }
      return { ok: false, status: raw.status, ...failure };
    }
    if (raw.status >= 200 && raw.status < 300 && (emptyBody || raw.body !== null)) {
      hooks.onContact();
      return { ok: true, status: raw.status, body: raw.body as T };
    }
    if (!failure || raw.status < 400) return { ok: false, status: raw.status, error: "network" };
    return { ok: false, status: raw.status, ...failure };
  }

  return {
    me: () => call("GET", "/api/me"),
    setCallsign: (callsign) => call("PUT", "/api/me/callsign", { callsign }),
    activity: () => call("POST", "/api/activity", undefined, true),
    users: () => call("GET", "/api/users"),
    invite: (email) => call("POST", "/api/users", { email }),
    remove: (id) => call("POST", `/api/users/${id}/remove`),
    inbox: (before) => call("GET", listPath("inbox", before)),
    sent: (before) => call("GET", listPath("sent", before)),
    room: (before) => call("GET", listPath("room", before)),
    send: (body) => call("POST", "/api/messages", body),
    open: (id) => call("POST", `/api/messages/${id}/open`),
    unmask: (id) => call("POST", `/api/messages/${id}/unmask`),
  };
}
