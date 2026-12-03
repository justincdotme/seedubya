import type { MeResponse, MessageDto, MessageSummaryDto, UserDto } from "../shared/protocol";
import type { Api, ApiFailure, ApiResult } from "./net/api";

export type Paged<M> = { messages: M[]; more: boolean };
export type ListBox = "inbox" | "sent";

// A fresh first page replaces the newest rows; the older pages already loaded stay below it.
// They stay only when the page overlaps them, since a page that falls short leaves unseen messages between the two.
export function mergeFirstPage<M extends { id: number }>(loaded: Paged<M>, page: Paged<M>): Paged<M> {
  const oldest = page.messages[page.messages.length - 1]?.id;
  const overlaps = oldest !== undefined && (loaded.messages[0]?.id ?? -1) >= oldest;
  const kept = page.more && overlaps ? loaded.messages.filter((m) => m.id < oldest) : [];
  return { messages: [...page.messages, ...kept], more: kept.length > 0 ? loaded.more : page.more };
}

export function appendOlderPage<M extends { id: number }>(loaded: readonly M[], page: Paged<M>): Paged<M> {
  const have = new Set(loaded.map((m) => m.id));
  return { messages: [...loaded, ...page.messages.filter((m) => !have.has(m.id))], more: page.more };
}

export function countRoomDevices(users: readonly UserDto[]): number {
  return users.reduce((n, u) => n + u.inRoom, 0);
}

export type StoreState = {
  me: UserDto | null;
  onlineTimeoutMinutes: number;
  roomHistoryMax: number;
  users: UserDto[];
  inbox: MessageSummaryDto[];
  sent: MessageDto[];
  unread: number;
  more: Record<ListBox, boolean>;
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
  loadOlder(box: ListBox): Promise<ApiFailure | null>;
  markRead(id: number): void;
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
    me: null, onlineTimeoutMinutes: 10, roomHistoryMax: 200, users: [], inbox: [], sent: [], unread: 0,
    more: { inbox: false, sent: false }, loaded: { users: false, inbox: false, sent: false }, liveRoomSize: null,
  };
  const listeners = new Set<() => void>();
  const changed = (): void => listeners.forEach((fn) => fn());
  const userById = (id: number): UserDto | null =>
    state.users.find((u) => u.id === id) ?? (state.me?.id === id ? state.me : null);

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
        state.roomHistoryMax = res.body.roomHistoryMax;
        changed();
      }
      return res;
    },
    async loadUsers() {
      const meBefore = state.me;
      const res = await api.users();
      if (!res.ok) return res;
      // A record set while the list was in flight, such as the callsign the welcome form saved, is newer than the list's copy.
      const fresher = state.me !== meBefore ? state.me : null;
      state.users = fresher ? res.body.users.map((u) => (u.id === fresher.id ? fresher : u)) : res.body.users;
      state.loaded.users = true;
      const self = state.users.find((u) => u.id === state.me?.id);
      if (self) state.me = self;
      changed();
      return null;
    },
    async loadInbox() {
      const res = await api.inbox();
      if (!res.ok) return res;
      ({ messages: state.inbox, more: state.more.inbox } = mergeFirstPage({ messages: state.inbox, more: state.more.inbox }, res.body));
      state.unread = res.body.unread;
      state.loaded.inbox = true;
      changed();
      return null;
    },
    async loadSent() {
      const res = await api.sent();
      if (!res.ok) return res;
      ({ messages: state.sent, more: state.more.sent } = mergeFirstPage({ messages: state.sent, more: state.more.sent }, res.body));
      state.loaded.sent = true;
      changed();
      return null;
    },
    async loadOlder(box) {
      if (box === "inbox") {
        const res = await api.inbox(state.inbox[state.inbox.length - 1]?.id);
        if (!res.ok) return res;
        ({ messages: state.inbox, more: state.more.inbox } = appendOlderPage(state.inbox, res.body));
        state.unread = res.body.unread;
      } else {
        const res = await api.sent(state.sent[state.sent.length - 1]?.id);
        if (!res.ok) return res;
        ({ messages: state.sent, more: state.more.sent } = appendOlderPage(state.sent, res.body));
      }
      changed();
      return null;
    },
    markRead(id) {
      state.inbox = state.inbox.map((m) => (m.id === id ? { ...m, read: true } : m));
      changed();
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
    userById,
    isOnline(id) {
      return userById(id)?.online ?? false;
    },
    unreadCount() {
      return state.unread;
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
