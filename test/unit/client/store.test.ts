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
