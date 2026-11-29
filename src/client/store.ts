import type { MeResponse, MessageDto, MessageSummaryDto, UserDto } from "../shared/protocol";
import type { Api, ApiFailure, ApiResult } from "./net/api";

export function countUnread(inbox: readonly MessageSummaryDto[]): number {
  return inbox.filter((m) => !m.read).length;
}

export function countRoomDevices(users: readonly UserDto[]): number {
  return users.reduce((n, u) => n + u.inRoom, 0);
}

export type StoreState = {
  me: UserDto | null;
  onlineTimeoutMinutes: number;
  users: UserDto[];
  inbox: MessageSummaryDto[];
  sent: MessageDto[];
  loaded: { users: boolean; inbox: boolean; sent: boolean };
  liveRoomSize: number | null;
};

export type Store = {
  readonly state: Readonly<StoreState>;
  me(): UserDto;
  loadMe(): Promise<ApiResult<MeResponse>>;
  loadUsers(): Promise<ApiFailure | null>;
  loadInbox(): Promise<ApiFailure | null>;
  loadSent(): Promise<ApiFailure | null>;
  setMe(user: UserDto): void;
  setLiveRoomSize(size: number | null): void;
  userById(id: number): UserDto | null;
  isOnline(id: number): boolean;
  unreadCount(): number;
  roomDevices(): number;
  subscribe(listener: () => void): () => void;
};

export function createStore(api: Api): Store {
  const state: StoreState = {
    me: null, onlineTimeoutMinutes: 10, users: [], inbox: [], sent: [],
    loaded: { users: false, inbox: false, sent: false }, liveRoomSize: null,
  };
  const listeners = new Set<() => void>();
  const changed = (): void => listeners.forEach((fn) => fn());

  return {
    state,
    me() {
      if (!state.me) throw new Error("store.me() called before boot");
      return state.me;
    },
    async loadMe() {
      const res = await api.me();
      if (res.ok) {
        state.me = res.body.user;
        state.onlineTimeoutMinutes = res.body.onlineTimeoutMinutes;
        changed();
      }
      return res;
    },
    async loadUsers() {
      const res = await api.users();
      if (!res.ok) return res;
      state.users = res.body.users;
      state.loaded.users = true;
      const self = state.users.find((u) => u.id === state.me?.id);
      if (self) state.me = self;
      changed();
      return null;
    },
    async loadInbox() {
      const res = await api.inbox();
      if (!res.ok) return res;
      state.inbox = res.body.messages;
      state.loaded.inbox = true;
      changed();
      return null;
    },
    async loadSent() {
      const res = await api.sent();
      if (!res.ok) return res;
      state.sent = res.body.messages;
      state.loaded.sent = true;
      changed();
      return null;
    },
    setMe(user) {
      state.me = user;
      state.users = state.users.map((u) => (u.id === user.id ? user : u));
      changed();
    },
    setLiveRoomSize(size) {
      state.liveRoomSize = size;
      changed();
    },
    userById(id) {
      return state.users.find((u) => u.id === id) ?? (state.me?.id === id ? state.me : null);
    },
    isOnline(id) {
      return this.userById(id)?.online ?? false;
    },
    unreadCount() {
      return countUnread(state.inbox);
    },
    roomDevices() {
      return state.liveRoomSize ?? countRoomDevices(state.users);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
