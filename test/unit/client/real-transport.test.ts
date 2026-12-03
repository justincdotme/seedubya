import { afterEach, describe, expect, it, vi } from "vitest";
import { REQUEST_LIMIT, createRequest } from "../../../src/client/net/real-transport";

function setup() {
  let clock = 0;
  const fetch = vi.fn(async () => ({ status: 200, text: async () => "{}" }));
  vi.stubGlobal("fetch", fetch);
  const onTrip = vi.fn();
  const request = createRequest(() => clock, onTrip);
  const advance = (ms: number): void => {
    clock += ms;
  };
  return { request, fetch, onTrip, advance };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the runaway request guard", () => {
  it("lets the limit's worth of calls in a minute reach fetch and stops the next one and every call after it", async () => {
    const { request, fetch, onTrip, advance } = setup();
    for (let i = 0; i < REQUEST_LIMIT; i++) {
      expect(await request("GET", "/api/me")).toEqual({ status: 200, body: {} });
      advance(100);
    }
    expect(await request("GET", "/api/me")).toEqual({ failed: true });
    advance(10 * 60_000);
    expect(await request("GET", "/api/me")).toEqual({ failed: true });
    expect(fetch).toHaveBeenCalledTimes(REQUEST_LIMIT);
    expect(onTrip).toHaveBeenCalledTimes(1);
  });

  it.each<[string, number[]]>([
    ["one call every 200 ms for five minutes", Array<number>(1_500).fill(200)],
    ["a full burst at the start of each minute", Array.from({ length: 3 * REQUEST_LIMIT }, (_, i) => (i % REQUEST_LIMIT === 0 && i > 0 ? 60_000 : 0))],
  ])("never trips on %s", async (_name, gaps) => {
    const { request, fetch, onTrip, advance } = setup();
    for (const gap of gaps) {
      advance(gap);
      await request("GET", "/api/me");
    }
    expect(fetch).toHaveBeenCalledTimes(gaps.length);
    expect(onTrip).not.toHaveBeenCalled();
  });
});
