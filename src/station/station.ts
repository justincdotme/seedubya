import { DurableObject } from "cloudflare:workers";
import { parseOrigins } from "../worker/origin";
import { apiError, type ApiResult } from "../worker/router";
import { createSchema } from "./schema";
import * as messages from "./messages";
import * as users from "./users";

export interface StationApi {
  me(email: string): Promise<ApiResult>;
  setCallsign(email: string, body: unknown): Promise<ApiResult>;
  activity(email: string): Promise<ApiResult>;
  listUsers(email: string): Promise<ApiResult>;
  invite(email: string, body: unknown): Promise<ApiResult>;
  removeUser(email: string, id: number): Promise<ApiResult>;
  listMessages(email: string, box: string | null, before: number | null): Promise<ApiResult>;
  sendDirect(email: string, body: unknown): Promise<ApiResult>;
  openMessage(email: string, id: number): Promise<ApiResult>;
  unmask(email: string, id: number): Promise<ApiResult>;
}

type Caller = { user: users.UserRow; view: users.UserView };

export class Station extends DurableObject<Env> implements StationApi {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    void ctx.blockConcurrencyWhile(async () => {
      createSchema(this.sql);
    });
  }

  async me(email: string): Promise<ApiResult> {
    const caller = this.caller(email);
    if (caller === null) return apiError(403, "not_member", { username: email });
    return {
      status: 200,
      body: { user: users.toUserDto(caller.user, caller.view), onlineTimeoutMinutes: this.timeoutMinutes() },
    };
  }

  async setCallsign(email: string, body: unknown): Promise<ApiResult> {
    return this.asMember(email, ({ user, view }) => users.setCallsign(this.sql, user, body, view));
  }

  async activity(email: string): Promise<ApiResult> {
    return this.asMember(email, () => ({ status: 204, body: null }));
  }

  async listUsers(email: string): Promise<ApiResult> {
    return this.asMember(email, ({ user, view }) => users.listUsers(this.sql, user, view));
  }

  async invite(email: string, body: unknown): Promise<ApiResult> {
    return this.asMember(email, ({ user, view }) => users.invite(this.sql, user, body, view, this.inviteLink()));
  }

  async removeUser(email: string, id: number): Promise<ApiResult> {
    return this.asMember(email, ({ user, view }) => users.removeUser(this.sql, user, id, view));
  }

  async listMessages(email: string, box: string | null, before: number | null): Promise<ApiResult> {
    return this.asMember(email, ({ user }) => messages.listMessages(this.sql, user, box, before));
  }

  async sendDirect(email: string, body: unknown): Promise<ApiResult> {
    return this.asMember(email, ({ user, view }) =>
      this.ctx.storage.transactionSync(() => messages.sendDirect(this.sql, user, body, view.now)),
    );
  }

  async openMessage(email: string, id: number): Promise<ApiResult> {
    return this.asMember(email, ({ user, view }) => messages.openMessage(this.sql, user, id, view.now));
  }

  async unmask(email: string, id: number): Promise<ApiResult> {
    return this.asMember(email, ({ user, view }) => messages.unmask(this.sql, user, id, view.now));
  }

  private asMember(email: string, work: (caller: Caller) => ApiResult): ApiResult {
    const caller = this.caller(email);
    return caller === null ? apiError(403, "not_member") : work(caller);
  }

  private caller(email: string): Caller | null {
    const now = Date.now();
    const admins = users.parseAdmins(this.env.ADMIN_EMAILS);
    const resolved = users.resolveCaller(this.sql, email, admins, now);
    if (resolved === null) return null;
    return {
      user: users.touchActivity(this.sql, resolved, now),
      view: { admins, now, timeoutMs: this.timeoutMinutes() * 60_000, inRoom: this.roomCounts() },
    };
  }

  private timeoutMinutes(): number {
    return Number(this.env.ONLINE_TIMEOUT_MINUTES);
  }

  private inviteLink(): string {
    return new URL("/", parseOrigins(this.env.APP_ORIGINS)[0]).href;
  }

  private roomCounts(): ReadonlyMap<number, number> {
    return new Map();
  }
}
