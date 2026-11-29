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
});
