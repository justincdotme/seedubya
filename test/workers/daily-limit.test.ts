import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSE_RATE, DAILY_SAVE_LIMIT, type MessageListResponse, type UserDto } from "../../src/shared/protocol";
import { SAVE_INTERVAL_MS } from "../../src/station/room";
import { api, closeAll, inStation, join, resetStation, signIn, type ApiReply } from "./helpers";

const HI = ".... .. / ...-.-";
const GM = "--. -- / ...-.-";
const DAY_MS = 86_400_000;
// Midday, so no step a test takes crosses into the next UTC day by accident.
const NOON = Date.UTC(2027, 0, 1, 12);
const TODAY = Math.floor(NOON / DAY_MS);
const TOMORROW = Date.UTC(2027, 0, 2);

let you: UserDto;
let dad: UserDto;

beforeEach(async () => {
  await resetStation();
  you = await signIn("you@example.com");
  dad = await signIn("dad@example.com");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
});

afterEach(async () => {
  vi.useRealTimers();
  await closeAll();
});

function seedCount(count: number): Promise<void> {
  return inStation((sql) => {
    sql.exec("INSERT INTO daily_sends (user_id, day, count) VALUES (?, ?, ?)", you.id, TODAY, count);
  });
}

function countOn(day: number): Promise<number | null> {
  return inStation(
    (sql) =>
      sql.exec<{ count: number }>("SELECT count FROM daily_sends WHERE user_id = ? AND day = ?", you.id, day).toArray()[0]
        ?.count ?? null,
  );
}

function sendDirect(tx: string, patch: Record<string, unknown> = {}): Promise<ApiReply> {
  return api("you@example.com", "POST", "/api/messages", { to: dad.id, code: HI, text: null, device: null, tx, ...patch });
}

async function sentIds(): Promise<number[]> {
  const reply = await api("you@example.com", "GET", "/api/messages?box=sent");
  return (reply.body as MessageListResponse).messages.map((m) => m.id);
}

describe("daily save limit", () => {
  it("counts room and direct saves toward one cap and refuses a direct send over it with 429", async () => {
    await seedCount(DAILY_SAVE_LIMIT - 1);
    const a = await join("you@example.com", "Phone");
    await a.frame("hello");
    a.sendJson({ t: "msg", tx: "room00000001", code: HI, text: null });
    const saved = await a.frame("msg");
    expect(await sendDirect("direct000001")).toEqual({ status: 429, body: { error: "daily_limit" } });
    expect(await sentIds()).toEqual([saved.id]);
    expect(await countOn(TODAY)).toBe(DAILY_SAVE_LIMIT);
  });

  it("refuses room msgs at the cap with daily_limit, stores none, and closes the socket on the third", async () => {
    await seedCount(DAILY_SAVE_LIMIT);
    const a = await join("you@example.com", "Phone");
    await a.frame("hello");
    const errors: unknown[] = [];
    for (const tx of ["refused00001", "refused00002", "refused00003"]) {
      a.sendJson({ t: "msg", tx, code: HI, text: null });
      errors.push(await a.frame("err"));
    }
    expect(errors).toEqual(
      ["refused00001", "refused00002", "refused00003"].map((tx) => ({ t: "err", tx, error: "daily_limit" })),
    );
    expect(await a.closed()).toBe(CLOSE_RATE);
    expect(await sentIds()).toEqual([]);
    expect(await countOn(TODAY)).toBe(DAILY_SAVE_LIMIT);
  });

  it.each([
    {
      kind: "room",
      saveTwice: async (): Promise<number[]> => {
        const a = await join("you@example.com", "Phone");
        await a.frame("hello");
        a.sendJson({ t: "msg", tx: "repeat000001", code: HI, text: null });
        const first = await a.frame("msg");
        a.sendJson({ t: "msg", tx: "repeat000001", code: HI, text: null });
        return [first.id, (await a.frame("msg")).id];
      },
    },
    {
      kind: "direct",
      saveTwice: async (): Promise<number[]> => {
        const replies = [await sendDirect("repeat000001"), await sendDirect("repeat000001")];
        return replies.map((reply) => (reply.body as { message: { id: number } }).message.id);
      },
    },
  ])("answers a repeated $kind tx at the cap with the saved message and does not count it", async ({ saveTwice }) => {
    await seedCount(DAILY_SAVE_LIMIT - 1);
    const [first, repeat] = await saveTwice();
    expect(repeat).toBe(first);
    expect(await sentIds()).toEqual([first]);
    expect(await countOn(TODAY)).toBe(DAILY_SAVE_LIMIT);
  });

  it("accepts room and direct saves again from 00:00 UTC the next day", async () => {
    await seedCount(DAILY_SAVE_LIMIT);
    expect((await sendDirect("today0000001")).status).toBe(429);
    vi.setSystemTime(TOMORROW);
    expect((await sendDirect("tomorrow0001")).status).toBe(201);
    const a = await join("you@example.com", "Phone");
    await a.frame("hello");
    a.sendJson({ t: "msg", tx: "tomorrow0002", code: GM, text: null });
    expect(await a.frame("msg")).toMatchObject({ tx: "tomorrow0002", at: TOMORROW });
    expect(await countOn(TODAY + 1)).toBe(2);
  });

  it("does not count invalid or rate-limited saves", async () => {
    expect(await sendDirect("invalid00001", { code: "..x" })).toEqual({ status: 400, body: { error: "invalid", field: "code" } });
    const a = await join("you@example.com", "Phone");
    await a.frame("hello");
    a.sendJson({ t: "msg", tx: "invalid00002", code: "..x", text: null });
    expect(await a.frame("err")).toMatchObject({ error: "invalid" });
    expect(await countOn(TODAY)).toBeNull();
    a.sendJson({ t: "msg", tx: "saved0000001", code: HI, text: null });
    await a.frame("msg");
    vi.setSystemTime(NOON + SAVE_INTERVAL_MS - 1);
    a.sendJson({ t: "msg", tx: "toosoon00001", code: GM, text: null });
    expect(await a.frame("err")).toMatchObject({ error: "rate_limited" });
    expect(await countOn(TODAY)).toBe(1);
  });
});
