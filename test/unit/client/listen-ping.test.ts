import { describe, expect, it } from "vitest";
import { createListenPing } from "../../../src/client/live/listen-ping";

const MIN = 60_000;

type Step = { at: number; connected?: boolean; hidden?: boolean; stop?: true };

function pingMinutes(steps: Step[], until: number): number[] {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const pings: number[] = [];
  const ping = createListenPing({
    now: () => now,
    setTimer: (fn, ms) => {
      seq += 1;
      timers.set(seq, { at: now + ms, fn });
      return seq;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
    },
    ping: () => {
      pings.push(now / MIN);
    },
  });
  const advance = (to: number): void => {
    for (;;) {
      const due = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!due || due[1].at > to) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = to;
  };
  let state = { connected: false, hidden: false };
  for (const step of steps) {
    advance(step.at * MIN);
    if (step.stop) ping.stop();
    else {
      state = { connected: step.connected ?? state.connected, hidden: step.hidden ?? state.hidden };
      ping.update(state);
    }
  }
  advance(until * MIN);
  return pings;
}

describe("listen ping", () => {
  it.each<{ name: string; steps: Step[]; until: number; want: number[] }>([
    { name: "a connected, visible listener pings every 5 minutes", steps: [{ at: 0, connected: true }], until: 16, want: [5, 10, 15] },
    {
      name: "repeated updates while connected add no pings",
      steps: [{ at: 0, connected: true }, { at: 1, connected: true }, { at: 4.9, connected: true }], until: 11, want: [5, 10],
    },
    { name: "never connected sends nothing", steps: [{ at: 0, hidden: false }], until: 20, want: [] },
    {
      name: "a hidden page sends nothing, and a return past due pings at once",
      steps: [{ at: 0, connected: true }, { at: 2, hidden: true }, { at: 9, hidden: false }], until: 15, want: [9, 14],
    },
    {
      name: "a return before due waits only for the rest of the interval",
      steps: [{ at: 0, connected: true }, { at: 1, hidden: true }, { at: 3, hidden: false }], until: 11, want: [5, 10],
    },
    {
      name: "connecting while hidden counts as contact, so the first ping waits for it",
      steps: [{ at: 0, connected: true, hidden: true }, { at: 3, hidden: false }], until: 9, want: [5],
    },
    {
      name: "a drop stops pings, and a reconnect waits a full interval",
      steps: [{ at: 0, connected: true }, { at: 4, connected: false }, { at: 7, connected: true }], until: 13, want: [12],
    },
    {
      name: "stop is final, even if the socket reports connected again",
      steps: [{ at: 0, connected: true }, { at: 3, stop: true }, { at: 4, connected: true }], until: 20, want: [],
    },
  ])("$name", ({ steps, until, want }) => {
    expect(pingMinutes(steps, until)).toEqual(want);
  });
});
