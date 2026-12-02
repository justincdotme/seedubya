import type { UserDto, UserStatus } from "../shared/protocol";
import { normalizeCallsign, normalizeEmail } from "../shared/validation";
import { apiError, type ApiResult } from "../worker/router";

export const ACTIVITY_WRITE_MS = 60_000;

export type UserRow = {
  id: number;
  email: string;
  callsign: string | null;
  status: UserStatus;
  invited_by: number | null;
  created_at: number;
  joined_at: number | null;
  last_active_at: number | null;
};

export type UserView = {
  admins: ReadonlySet<string>;
  now: number;
  timeoutMs: number;
  inRoom: ReadonlyMap<number, number>;
};

export function parseAdmins(adminEmails: string): Set<string> {
  const admins = new Set<string>();
  for (const entry of adminEmails.split(",")) {
    const email = normalizeEmail(entry);
    if (email !== null) admins.add(email);
  }
  return admins;
}

export function bodyField(body: unknown, name: string): unknown {
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}

export function findUserByEmail(sql: SqlStorage, email: string): UserRow | null {
  return sql.exec<UserRow>("SELECT * FROM users WHERE email = ?", email).toArray()[0] ?? null;
}

export function findUserById(sql: SqlStorage, id: number): UserRow | null {
  return sql.exec<UserRow>("SELECT * FROM users WHERE id = ?", id).toArray()[0] ?? null;
}

export function resolveCaller(
  sql: SqlStorage,
  email: string,
  admins: ReadonlySet<string>,
  now: number,
): UserRow | null {
  const row = findUserByEmail(sql, email);
  if (row === null) {
    if (!admins.has(email)) return null;
    return sql
      .exec<UserRow>(
        "INSERT INTO users (email, status, created_at, joined_at) VALUES (?, 'active', ?, ?) RETURNING *",
        email,
        now,
        now,
      )
      .one();
  }
  if (row.status === "invited") {
    return sql
      .exec<UserRow>("UPDATE users SET status = 'active', joined_at = ? WHERE id = ? RETURNING *", now, row.id)
      .one();
  }
  return row.status === "active" ? row : null;
}

export function touchActivity(sql: SqlStorage, user: UserRow, now: number): UserRow {
  if (user.last_active_at !== null && now - user.last_active_at <= ACTIVITY_WRITE_MS) return user;
  sql.exec("UPDATE users SET last_active_at = ? WHERE id = ?", now, user.id);
  return { ...user, last_active_at: now };
}

export function isOnline(user: UserRow, inRoom: number, now: number, timeoutMs: number): boolean {
  if (user.status !== "active") return false;
  if (inRoom > 0) return true;
  return user.last_active_at !== null && now - user.last_active_at < timeoutMs;
}

export function toUserDto(user: UserRow, view: UserView): UserDto {
  const inRoom = user.status === "active" ? (view.inRoom.get(user.id) ?? 0) : 0;
  return {
    id: user.id,
    username: user.email,
    callsign: user.callsign,
    status: user.status,
    isAdmin: view.admins.has(user.email),
    lastActiveAt: user.last_active_at,
    online: isOnline(user, inRoom, view.now, view.timeoutMs),
    inRoom,
  };
}

export function setCallsign(sql: SqlStorage, caller: UserRow, body: unknown, view: UserView): ApiResult {
  const callsign = normalizeCallsign(bodyField(body, "callsign"));
  if (callsign === null) return apiError(400, "invalid", { field: "callsign" });
  const holder = sql.exec<{ id: number }>("SELECT id FROM users WHERE callsign = ?", callsign).toArray()[0];
  if (holder !== undefined && holder.id !== caller.id) return apiError(409, "conflict", { field: "callsign" });
  const updated = sql
    .exec<UserRow>("UPDATE users SET callsign = ? WHERE id = ? RETURNING *", callsign, caller.id)
    .one();
  return { status: 200, body: { user: toUserDto(updated, view) } };
}

export function listUsers(sql: SqlStorage, caller: UserRow, view: UserView): ApiResult {
  const rows = view.admins.has(caller.email)
    ? sql.exec<UserRow>("SELECT * FROM users ORDER BY id").toArray()
    : sql.exec<UserRow>("SELECT * FROM users WHERE status = 'active' ORDER BY id").toArray();
  return { status: 200, body: { users: rows.map((row) => toUserDto(row, view)) } };
}

export function invite(
  sql: SqlStorage,
  caller: UserRow,
  body: unknown,
  view: UserView,
  inviteLink: string,
): ApiResult {
  if (!view.admins.has(caller.email)) return apiError(403, "forbidden");
  const email = normalizeEmail(bodyField(body, "email"));
  if (email === null) return apiError(400, "invalid", { field: "email" });
  const existing = findUserByEmail(sql, email);
  if (existing !== null && existing.status !== "removed") return apiError(409, "conflict", { field: "email" });
  const row =
    existing === null
      ? sql
          .exec<UserRow>(
            "INSERT INTO users (email, status, invited_by, created_at) VALUES (?, 'invited', ?, ?) RETURNING *",
            email,
            caller.id,
            view.now,
          )
          .one()
      : sql
          .exec<UserRow>(
            "UPDATE users SET status = 'invited', invited_by = ? WHERE id = ? RETURNING *",
            caller.id,
            existing.id,
          )
          .one();
  return { status: 201, body: { user: toUserDto(row, view), inviteLink } };
}

export function removeUser(sql: SqlStorage, caller: UserRow, id: number, view: UserView): ApiResult {
  if (!view.admins.has(caller.email)) return apiError(403, "forbidden");
  const target = findUserById(sql, id);
  if (target === null) return apiError(404, "not_found");
  if (view.admins.has(target.email)) return apiError(403, "forbidden");
  const removed = sql.exec<UserRow>("UPDATE users SET status = 'removed' WHERE id = ? RETURNING *", id).one();
  return { status: 200, body: { user: toUserDto(removed, view) } };
}
