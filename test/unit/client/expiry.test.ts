import { describe, expect, it } from "vitest";
import { createExpiry } from "../../../src/client/expiry";

describe("createExpiry", () => {
  it.each([
    { name: "a listener added before expiry hears it once", subscribeAfter: false },
    { name: "a listener added after expiry hears it at once, so a late view never opens a socket", subscribeAfter: true },
  ])("$name", ({ subscribeAfter }) => {
    const expiry = createExpiry();
    let calls = 0;
    if (!subscribeAfter) expiry.onExpired(() => calls++);
    expiry.expire();
    if (subscribeAfter) expiry.onExpired(() => calls++);
    expect(calls).toBe(1);
    expiry.expire();
    expect(calls).toBe(1);
    expect(expiry.expired()).toBe(true);
  });

  it("a listener removed before expiry is not called", () => {
    const expiry = createExpiry();
    let calls = 0;
    const off = expiry.onExpired(() => calls++);
    off();
    expiry.expire();
    expect(calls).toBe(0);
  });
});
