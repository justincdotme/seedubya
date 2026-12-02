import { DurableObject } from "cloudflare:workers";
import {
  CLOSE_FULL,
  CLOSE_RATE,
  CLOSE_REMOVED,
  PING,
  PONG,
  parseClientFrame,
  type MsgFrame,
  type ServerFrame,
  type SymFrame,
} from "../shared/protocol";
import { VERIFIED_EMAIL_HEADER } from "../worker/headers";
import { parseOrigins } from "../worker/origin";
import { apiError, json, type ApiResult } from "../worker/router";
import * as messages from "./messages";
import * as room from "./room";
import { createSchema } from "./schema";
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
  // Per member and in memory, so a wake from hibernation starts them afresh; a runaway client keeps the object awake.
  private readonly frames = new Map<number, room.FrameBucket>();
  private readonly saves = new Map<number, number>();
  private readonly refusals = new Map<number, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    void ctx.blockConcurrencyWhile(async () => {
      createSchema(this.sql);
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async me(email: string): Promise<ApiResult> {
    const caller = this.caller(email);
    if (caller === null) return apiError(403, "not_member", { username: email });
    return {
      status: 200,
      body: {
        user: users.toUserDto(caller.user, caller.view),
        onlineTimeoutMinutes: this.timeoutMinutes(),
        roomHistoryMax: Number(this.env.ROOM_HISTORY_MAX),
      },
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
    const removal = this.asMember(email, ({ user, view }) => users.removeUser(this.sql, user, id, view));
    if (removal.status === 200) this.closeMember(id);
    return removal;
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

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
    const email = request.headers.get(VERIFIED_EMAIL_HEADER);
    const caller = email === null ? null : this.caller(email);
    if (caller === null) return json(apiError(403, "not_member"));
    const present = this.openSockets();
    const attachments = present.map(room.readAttachment);
    if (!room.admits(attachments, caller.user.id)) return closedAsFull();
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const joined: room.Attachment = {
      userId: caller.user.id,
      device: room.deviceFromUrl(new URL(request.url)),
      conn: room.newConnId(new Set(attachments.map((attachment) => attachment.conn))),
    };
    server.serializeAttachment(joined);
    const entries = room.roomEntries([...attachments, joined]);
    send(server, { t: "hello", you: joined.userId, self: joined.conn, room: entries });
    for (const ws of [...present, server]) send(ws, { t: "room", room: entries });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Frames can still arrive after the Station closed this socket for the rate limit or a removal.
    // The marker lives in the attachment because a socket woken from hibernation is a new object.
    // A socket the client is closing still counts, because the client sent these frames before its close.
    const from = room.readAttachment(ws);
    if (from.closed === true) return;
    const now = Date.now();
    const counted = room.countFrame(this.frames.get(from.userId), now);
    this.frames.set(from.userId, counted.bucket);
    if (counted.exceeded) {
      this.closeSocket(ws, CLOSE_RATE, "too many frames");
      return;
    }
    const frame = typeof message === "string" ? parseClientFrame(message) : null;
    if (frame === null) return;
    const sender = users.findUserById(this.sql, from.userId);
    if (sender === null || sender.status !== "active") {
      this.closeSocket(ws, CLOSE_REMOVED, "removed");
      return;
    }
    if (frame.t === "sym") {
      users.touchActivity(this.sql, sender, now);
      this.relaySym(ws, from, frame);
    } else this.saveRoomMessage(ws, from, sender, frame, now);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    answerClose(ws, code, reason);
    this.forget(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.forget(ws);
  }

  private relaySym(ws: WebSocket, from: room.Attachment, frame: SymFrame): void {
    const relayed: ServerFrame = { t: "sym", c: from.conn, from: from.userId, d: from.device, tx: frame.tx, s: frame.s };
    for (const other of this.openSockets()) {
      if (other !== ws) send(other, relayed);
    }
  }

  private saveRoomMessage(
    ws: WebSocket,
    from: room.Attachment,
    sender: users.UserRow,
    frame: MsgFrame,
    now: number,
  ): void {
    // The client sends a msg again after a reconnect when its echo never came, so a stored tx is answered, not stored twice.
    const saved = messages.findByTx(this.sql, sender.id, frame.tx);
    if (saved !== null) {
      send(ws, {
        t: "msg",
        c: from.conn,
        from: from.userId,
        d: saved.device ?? "",
        tx: frame.tx,
        id: saved.id,
        code: saved.code,
        text: saved.text,
        at: saved.created_at,
      });
      return;
    }
    const check = messages.checkContent(frame.code, frame.text);
    if (!check.ok) {
      send(ws, { t: "err", tx: frame.tx, error: "invalid", field: check.field });
      return;
    }
    // Each save writes a row per member, so a looping client is held to the pace a person sends at.
    if (!room.admitsSave(this.saves.get(sender.id), now)) {
      this.refuseSave(ws, sender.id, frame.tx, "rate_limited");
      return;
    }
    if (!messages.underDailyLimit(this.sql, sender.id, now)) {
      this.refuseSave(ws, sender.id, frame.tx, "daily_limit");
      return;
    }
    this.saves.set(sender.id, now);
    this.refusals.delete(sender.id);
    users.touchActivity(this.sql, sender, now);
    const sockets = this.openSockets();
    const present = new Set(sockets.map((socket) => room.readAttachment(socket).userId));
    const device = from.device === "" ? null : from.device;
    const id = this.ctx.storage.transactionSync(() =>
      messages.storeRoomMessage(this.sql, sender, check.content, device, frame.tx, present, now),
    );
    const relayed: ServerFrame = {
      t: "msg",
      c: from.conn,
      from: from.userId,
      d: from.device,
      tx: frame.tx,
      id,
      code: check.content.code,
      text: check.content.text,
      at: now,
    };
    for (const socket of sockets) send(socket, relayed);
  }

  private refuseSave(ws: WebSocket, userId: number, tx: string, error: "rate_limited" | "daily_limit"): void {
    const refused = (this.refusals.get(userId) ?? 0) + 1;
    this.refusals.set(userId, refused);
    send(ws, { t: "err", tx, error });
    // Neither limit stops a looping client from trying again, so a run of refusals ends its socket.
    if (refused >= room.REFUSALS_BEFORE_CLOSE) this.closeSocket(ws, CLOSE_RATE, "sending too fast");
  }

  private closeSocket(ws: WebSocket, code: number, reason: string): void {
    this.shutSocket(ws, code, reason);
    this.forget(ws);
  }

  private shutSocket(ws: WebSocket, code: number, reason: string): void {
    ws.serializeAttachment({ ...room.readAttachment(ws), closed: true });
    if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
  }

  private closeMember(userId: number): void {
    const sockets = this.openSockets();
    const leaving = sockets.filter((ws) => room.readAttachment(ws).userId === userId);
    if (leaving.length === 0) return;
    for (const ws of leaving) this.shutSocket(ws, CLOSE_REMOVED, "removed");
    this.broadcastRoom(sockets.filter((ws) => !leaving.includes(ws)));
  }

  private forget(ws: WebSocket): void {
    this.broadcastRoom(this.openSockets().filter((socket) => socket !== ws));
  }

  private broadcastRoom(sockets: WebSocket[]): void {
    const entries = room.roomEntries(sockets.map(room.readAttachment));
    for (const socket of sockets) send(socket, { t: "room", room: entries });
  }

  private openSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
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
    return room.roomCounts(this.openSockets().map(room.readAttachment));
  }
}

// A browser cannot read why an upgrade was refused, so a full room accepts the socket only to close it with a reason.
// accept() rather than acceptWebSocket keeps it out of getWebSockets, so the room never lists or counts it.
function closedAsFull(): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(CLOSE_FULL, "room full");
  return new Response(null, { status: 101, webSocket: client });
}

// Hibernated sockets get no automatic close reply, so the client would wait for one that never comes.
function answerClose(ws: WebSocket, code: number, reason: string): void {
  if (ws.readyState !== WebSocket.CLOSING) return;
  try {
    ws.close(code, reason);
  } catch {
    // close() refuses reserved codes such as 1005, which only means the client sent no code.
    ws.close();
  }
}

function send(ws: WebSocket, frame: ServerFrame): void {
  try {
    ws.send(JSON.stringify(frame));
  } catch {
    // A socket can drop between listing and sending; its close handler updates the room.
  }
}
