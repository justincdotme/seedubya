import { describe, expect, it, vi } from "vitest";
import { createActivity } from "../../../src/client/net/activity";
import type { Api, ApiResult } from "../../../src/client/net/api";

function setup() {
  let now = 0;
  const activity = vi.fn(async (): Promise<ApiResult<null>> => ({ ok: true, status: 204, body: null }));
  const tracker = createActivity({
    api: { activity } as unknown as Api,
    now: () => now,
    timeoutMinutes: () => 10,
  });
  return {
    tracker,
    activity,
    at: (ms: number) => {
      now = ms;
    },
  };
}

describe("createActivity", () => {
  it.each<[string, number, number]>([
    ["exactly half the timeout after contact", 300_000, 0],
    ["just over half the timeout after contact", 300_001, 1],
  ])("sends %s: %i calls", (_name, nudgeAt, calls) => {
    const { tracker, activity, at } = setup();
    tracker.contact();
    at(nudgeAt);
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(calls);
  });

  it("sends on the first nudge when there has been no contact", () => {
    const { tracker, activity } = setup();
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(1);
  });

  it("counts any later contact, not only its own call", () => {
    const { tracker, activity, at } = setup();
    tracker.contact();
    at(400_000);
    tracker.contact();
    at(700_000);
    tracker.nudge();
    expect(activity).not.toHaveBeenCalled();
    at(700_001);
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(1);
  });

  it("sends once for a burst of input", () => {
    const { tracker, activity, at } = setup();
    tracker.contact();
    at(300_001);
    tracker.nudge();
    tracker.nudge();
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(1);
  });

  it("sends again on the next nudge after a call fails", async () => {
    const { tracker, activity, at } = setup();
    activity.mockResolvedValueOnce({ ok: false, status: 0, error: "network" } as ApiResult<null>);
    tracker.nudge();
    await Promise.resolve();
    await Promise.resolve();
    at(1);
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(2);
  });

  it("does not send while a call is in flight", () => {
    const { tracker, activity, at } = setup();
    activity.mockReturnValueOnce(new Promise(() => {}));
    tracker.nudge();
    at(600_000);
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(1);
  });

  it("holds off the next nudge for half the timeout after a successful call", async () => {
    const { tracker, activity, at } = setup();
    activity.mockImplementationOnce(async () => {
      tracker.contact();
      return { ok: true, status: 204, body: null };
    });
    tracker.nudge();
    await Promise.resolve();
    await Promise.resolve();
    at(300_000);
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(1);
    at(300_001);
    tracker.nudge();
    expect(activity).toHaveBeenCalledTimes(2);
  });

  it("pings even right after contact, because received frames do not refresh activity on the server", () => {
    const { tracker, activity } = setup();
    tracker.contact();
    tracker.ping();
    expect(activity).toHaveBeenCalledTimes(1);
  });

  it.each<[string, "nudge" | "ping", "nudge" | "ping"]>([
    ["a ping while a nudge's call is in flight", "nudge", "ping"],
    ["a nudge while a ping's call is in flight", "ping", "nudge"],
    ["a second ping while the first is in flight", "ping", "ping"],
  ])("sends one call for %s", (_name, first, second) => {
    const { tracker, activity, at } = setup();
    activity.mockReturnValueOnce(new Promise(() => {}));
    tracker[first]();
    at(600_000);
    tracker[second]();
    expect(activity).toHaveBeenCalledTimes(1);
  });
});
