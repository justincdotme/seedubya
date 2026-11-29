import { DurableObject } from "cloudflare:workers";
import type { ApiResult } from "../worker/router";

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

export class Station extends DurableObject<Env> {}
