import { describe, expect, it } from "vitest";
import { hostAllowed, parseArgs, parseHost } from "../../dev/fake-access.mjs";

describe("fake-access --host validation", () => {
  it.each(["0", "::0", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0", "000.0.0.0", "0x0", "", "0.0.0.0", "::", "[::]"])(
    "refuses %j",
    (value) => {
      expect(() => parseHost(value)).toThrow(/--host takes one/);
    },
  );

  it.each([
    ["127.0.0.1", "127.0.0.1"],
    ["192.168.1.20", "192.168.1.20"],
    ["fe80::1", "fe80::1"],
    ["[fe80::1]", "fe80::1"],
  ])("accepts %j", (value, expected) => {
    expect(parseHost(value)).toBe(expected);
  });

  it("refuses an empty value given to the flag", () => {
    expect(() => parseArgs(["--host", "", "you@example.com"])).toThrow(/--host takes one/);
  });
});

describe("fake-access Host check", () => {
  const bound = ["127.0.0.1", "192.168.1.20", "fe80::1"];

  it.each(["localhost:8788", "127.0.0.1:8789", "LOCALHOST", "192.168.1.20:8788", "[fe80::1]:8788"])(
    "allows %j",
    (header) => {
      expect(hostAllowed(header, bound)).toBe(true);
    },
  );

  it.each(["evil.example.com:8788", "192.168.1.21:8788", "localhost.evil.example.com", "", "a b", undefined])(
    "refuses %j",
    (header) => {
      expect(hostAllowed(header, bound)).toBe(false);
    },
  );
});
