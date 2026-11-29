import { describe, expect, it } from "vitest";
import type { MessageSummaryDto, UserDto } from "../../../src/shared/protocol";
import type { Api } from "../../../src/client/net/api";
import { countRoomDevices, countUnread, createStore } from "../../../src/client/store";

const summary = (id: number, read: boolean): MessageSummaryDto => ({
  id, kind: "direct", from: { id: 9, username: "dad@example.com", callsign: "N1CALL" },
  device: null, createdAt: 0, length: 3, read, firstUnmaskedAt: null,
});
const user = (id: number, inRoom: number): UserDto => ({
  id, username: `u${id}@example.com`, callsign: null, status: "active", isAdmin: false, lastActiveAt: null, online: inRoom > 0, inRoom,
});

describe("countUnread", () => {
  it.each([
    { name: "empty inbox", inbox: [], want: 0 },
    { name: "only unread rows count", inbox: [summary(1, false), summary(2, true), summary(3, false)], want: 2 },
  ])("$name", ({ inbox, want }) => {
    expect(countUnread(inbox)).toBe(want);
  });
});

describe("countRoomDevices", () => {
  it.each([
    { name: "nobody in the room", users: [user(7, 0), user(9, 0)], want: 0 },
    { name: "a member on two devices counts twice", users: [user(7, 2), user(9, 1)], want: 3 },
  ])("$name", ({ users, want }) => {
    expect(countRoomDevices(users)).toBe(want);
  });
});

describe("setMe", () => {
  it("updates the member's own row in the user list, so pickers show the new callsign before users reload", async () => {
    const self = user(7, 0);
    const api = {
      me: async () => ({ ok: true, status: 200, body: { user: self, onlineTimeoutMinutes: 10 } }),
      users: async () => ({ ok: true, status: 200, body: { users: [self, user(9, 0)] } }),
    } as unknown as Api;
    const store = createStore(api);
    await store.loadMe();
    await store.loadUsers();
    store.setMe({ ...self, callsign: "N0CALL" });
    expect(store.state.users.map((u) => u.callsign)).toEqual(["N0CALL", null]);
  });
});

describe("loadUsers", () => {
  const self = user(7, 0);
  const meBody = { ok: true, status: 200, body: { user: self, onlineTimeoutMinutes: 10 } };

  it("refreshes the member's own record from the list, so the top bar sees the room count change", async () => {
    const api = {
      me: async () => meBody,
      users: async () => ({ ok: true, status: 200, body: { users: [{ ...self, online: true, inRoom: 1 }] } }),
    } as unknown as Api;
    const store = createStore(api);
    await store.loadMe();
    await store.loadUsers();
    expect(store.me().inRoom).toBe(1);
  });

  it("a list requested before the welcome form saved keeps the new callsign", async () => {
    let answer: (users: UserDto[]) => void = () => {};
    const api = {
      me: async () => meBody,
      users: () => new Promise((done) => {
        answer = (users) => done({ ok: true, status: 200, body: { users } });
      }),
    } as unknown as Api;
    const store = createStore(api);
    await store.loadMe();
    const loading = store.loadUsers();
    store.setMe({ ...self, callsign: "N0CALL" });
    answer([self, user(9, 0)]);
    await loading;
    expect(store.me().callsign).toBe("N0CALL");
    expect(store.state.users.map((u) => u.callsign)).toEqual(["N0CALL", null]);
  });
});

describe("roomDevices", () => {
  it.each([
    { name: "the live room's own count wins over the user list", size: 1, want: 1 },
    { name: "outside the room the user list is counted", size: null, want: 3 },
  ])("$name", async ({ size, want }) => {
    const api = { users: async () => ({ ok: true, status: 200, body: { users: [user(7, 2), user(9, 1)] } }) } as unknown as Api;
    const store = createStore(api);
    await store.loadUsers();
    store.setLiveRoomSize(size);
    expect(store.roomDevices()).toBe(want);
  });
});

describe("isOnline", () => {
  it("works when called without the store as its receiver", async () => {
    const api = { users: async () => ({ ok: true, status: 200, body: { users: [user(9, 1)] } }) } as unknown as Api;
    const store = createStore(api);
    await store.loadUsers();
    const { isOnline } = store;
    expect(isOnline(9)).toBe(true);
  });
});
