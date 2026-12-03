import { describe, expect, it } from "vitest";
import { tokenFromRequest } from "../../../src/worker/auth";

function request(headers: Record<string, string>): Request {
  return new Request("https://cw.example.com/", { headers });
}

type TokenCase = { name: string; headers: Record<string, string>; expected: string | null };

describe("tokenFromRequest", () => {
  it.each<TokenCase>([
    { name: "the header alone", headers: { "Cf-Access-Jwt-Assertion": "from-header" }, expected: "from-header" },
    { name: "the cookie alone", headers: { Cookie: "CF_Authorization=from-cookie" }, expected: "from-cookie" },
    { name: "the cookie among others", headers: { Cookie: "theme=dark; CF_Authorization=from-cookie; lang=en" }, expected: "from-cookie" },
    {
      name: "the header when both are present",
      headers: { "Cf-Access-Jwt-Assertion": "from-header", Cookie: "CF_Authorization=from-cookie" },
      expected: "from-header",
    },
    { name: "nothing from a cookie that only ends with the name", headers: { Cookie: "XCF_Authorization=other" }, expected: null },
    { name: "nothing from an empty cookie value", headers: { Cookie: "CF_Authorization=" }, expected: null },
    { name: "nothing when neither is present", headers: {}, expected: null },
  ])("reads $name", ({ headers, expected }) => {
    expect(tokenFromRequest(request(headers))).toBe(expected);
  });
});
