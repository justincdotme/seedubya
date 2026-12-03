import { createLocalJWKSet, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { createSigner, hostAllowed, parseArgs, parseHost } from "../../dev/fake-access.mjs";

describe("fake-access signing key", () => {
  it("verifies its own tokens against its key set", async () => {
    const signer = await createSigner();
    const { payload } = await jwtVerify(await signer.sign("you@example.com"), createLocalJWKSet(JSON.parse(signer.certs)), {
      issuer: "http://127.0.0.1:8788",
      audience: "local-dev",
    });
    expect(payload.email).toBe("you@example.com");
  });

  // jose refetches a remote key set only for an unknown kid, so a reused kid would fail signatures until its cache expires.
  it("gives a restarted script's tokens a kid the previous key set does not hold", async () => {
    const before = createLocalJWKSet(JSON.parse((await createSigner()).certs));
    const restarted = await createSigner();
    await expect(jwtVerify(await restarted.sign("you@example.com"), before)).rejects.toMatchObject({ code: "ERR_JWKS_NO_MATCHING_KEY" });
  });
});

describe("fake-access --host validation", () => {
  it.each(["0", "::0", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0", "000.0.0.0", "0x0", "", "0.0.0.0", "::", "[::]"])(
    "refuses %j",
    (value) => {
      expect(() => parseHost(value)).toThrow(/--host takes one/);
    },
  );

  it.each([
    ["127.0.0.1", "127.0.0.1"],
    ["192.0.2.20", "192.0.2.20"],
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
  const bound = ["127.0.0.1", "192.0.2.20", "fe80::1"];

  it.each(["localhost:8788", "127.0.0.1:8789", "LOCALHOST", "192.0.2.20:8788", "[fe80::1]:8788"])(
    "allows %j",
    (header) => {
      expect(hostAllowed(header, bound)).toBe(true);
    },
  );

  it.each(["evil.example.com:8788", "192.0.2.21:8788", "localhost.evil.example.com", "", "a b", undefined])(
    "refuses %j",
    (header) => {
      expect(hostAllowed(header, bound)).toBe(false);
    },
  );
});
