import { describe, expect, it } from "vitest";
import type { MessageSummaryDto, SummaryListResponse, UserDto } from "../../../src/shared/protocol";
import type { Api, ApiResult } from "../../../src/client/net/api";
import { appendOlderPage, countRoomDevices, createStore, mergeFirstPage } from "../../../src/client/store";

const summary = (id: number, read: boolean): MessageSummaryDto => ({
  id, kind: "direct", from: { id: 9, username: "dad@example.com", callsign: "N1CALL" },
  device: null, createdAt: 0, length: 3, read, firstUnmaskedAt: null,
});
const user = (id: number, inRoom: number): UserDto => ({
  id, username: `u${id}@example.com`, callsign: null, status: "active", isAdmin: false, lastActiveAt: null, online: inRoom > 0, inRoom,
});

const ids = (n: number, from: number): Array<{ id: number }> => Array.from({ length: n }, (_, i) => ({ id: from - i }));

describe("mergeFirstPage", () => {
  it.each([
    {
      name: "nothing loaded yet takes the page as it is",
      loaded: { messages: [], more: false }, page: { messages: ids(3, 30), more: true },
      want: { ids: [30, 29, 28], more: true },
    },
    {
      name: "older pages below the fresh page stay, with their own more",
      loaded: { messages: ids(6, 30), more: false }, page: { messages: ids(3, 31), more: true },
      want: { ids: [31, 30, 29, 28, 27, 26, 25], more: false },
    },
    {
      name: "rows the fresh page repeats come from the fresh page",
      loaded: { messages: [{ id: 30, v: "old" }, { id: 29, v: "old" }, { id: 28, v: "old" }], more: true },
      page: { messages: [{ id: 30, v: "new" }, { id: 29, v: "new" }], more: true },
      want: { ids: [30, 29, 28], more: true },
    },
    {
      name: "a fresh page with nothing older replaces everything",
      loaded: { messages: ids(4, 30), more: false }, page: { messages: ids(2, 32), more: false },
      want: { ids: [32, 31], more: false },
    },
    {
      name: "loaded rows that the fresh page does not reach are dropped, since messages between them are missing",
      loaded: { messages: ids(5, 5), more: false }, page: { messages: ids(3, 60), more: true },
      want: { ids: [60, 59, 58], more: true },
    },
    {
      name: "a page that reaches no further than before keeps the first page's more",
      loaded: { messages: ids(3, 30), more: true }, page: { messages: ids(3, 30), more: true },
      want: { ids: [30, 29, 28], more: true },
    },
  ])("$name", ({ loaded, page, want }) => {
    const merged = mergeFirstPage<{ id: number; v?: string }>(loaded, page);
    expect({ ids: merged.messages.map((m) => m.id), more: merged.more }).toEqual(want);
    if (page.messages[0] && "v" in page.messages[0]) expect(merged.messages.slice(0, 2).map((m) => m.v)).toEqual(["new", "new"]);
  });
});

describe("appendOlderPage", () => {
  it.each([
    { name: "adds the next page below the loaded rows", loaded: ids(3, 30), page: { messages: ids(2, 27), more: true }, want: { ids: [30, 29, 28, 27, 26], more: true } },
    { name: "drops a row the list already holds", loaded: ids(3, 30), page: { messages: ids(3, 28), more: false }, want: { ids: [30, 29, 28, 27, 26], more: false } },
    { name: "an empty last page ends the list", loaded: ids(2, 30), page: { messages: [], more: false }, want: { ids: [30, 29], more: false } },
  ])("$name", ({ loaded, page, want }) => {
    const appended = appendOlderPage(loaded, page);
    expect({ ids: appended.messages.map((m) => m.id), more: appended.more }).toEqual(want);
  });
});

describe("inbox paging", () => {
  type Reply = ApiResult<SummaryListResponse>;
  const inboxPage = (from: number, n: number, more: boolean, unread: number): Reply => ({
    ok: true, status: 200, body: { messages: Array.from({ length: n }, (_, i) => summary(from - i, true)), more, unread },
  });

  function setup(replies: Reply[]) {
    const asked: Array<number | undefined> = [];
    const api = {
      inbox: async (before?: number) => {
        asked.push(before);
        const next = replies.shift();
        if (!next) throw new Error("no reply left");
        return next;
      },
    } as unknown as Api;
    return { store: createStore(api), asked };
  }

  it("counts unread from the server's total, not from the rows loaded", async () => {
    const { store } = setup([inboxPage(200, 50, true, 73)]);
    await store.loadInbox();
    expect(store.unreadCount()).toBe(73);
  });

  it("asks for the page below the oldest loaded row and takes its unread total", async () => {
    const { store, asked } = setup([inboxPage(200, 50, true, 73), inboxPage(150, 20, false, 72)]);
    await store.loadInbox();
    expect(await store.loadOlder("inbox")).toBeNull();
    expect(asked).toEqual([undefined, 151]);
    expect([store.state.inbox.length, store.state.more.inbox, store.unreadCount()]).toEqual([70, false, 72]);
  });

  it("keeps the loaded rows, more and unread count when an older page fails", async () => {
    const failure: Reply = { ok: false, status: 0, error: "network" };
    const { store } = setup([inboxPage(200, 50, true, 73), failure]);
    await store.loadInbox();
    expect(await store.loadOlder("inbox")).toEqual(failure);
    expect([store.state.inbox.length, store.state.more.inbox, store.unreadCount()]).toEqual([50, true, 73]);
  });

  it("keeps older pages through a reload of the first page", async () => {
    const { store } = setup([inboxPage(200, 50, true, 5), inboxPage(150, 50, true, 5), inboxPage(201, 50, true, 4)]);
    await store.loadInbox();
    await store.loadOlder("inbox");
    await store.loadInbox();
    expect([store.state.inbox.length, store.state.inbox[0]?.id, store.state.inbox.at(-1)?.id, store.state.more.inbox]).toEqual([101, 201, 101, true]);
  });

  it("marks an opened row read wherever it sits in the loaded pages", async () => {
    const { store } = setup([{ ok: true, status: 200, body: { messages: [summary(5, false), summary(4, false)], more: false, unread: 2 } }]);
    await store.loadInbox();
    store.markRead(4);
    expect(store.state.inbox.map((m) => m.read)).toEqual([false, true]);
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
      me: async () => ({ ok: true, status: 200, body: { user: self, onlineTimeoutMinutes: 10, roomHistoryMax: 200 } }),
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
  const meBody = { ok: true, status: 200, body: { user: self, onlineTimeoutMinutes: 10, roomHistoryMax: 200 } };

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
