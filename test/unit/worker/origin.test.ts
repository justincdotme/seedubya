import { describe, expect, it } from "vitest";
import { isOriginList, originAllowed } from "../../../src/worker/origin";

const LIST = "https://cw.example.com, http://localhost:8788";

function request(origin: string | null): Request {
  return new Request("https://cw.example.com/api/activity", {
    method: "POST",
    headers: origin === null ? {} : { Origin: origin },
  });
}

describe("originAllowed", () => {
  it.each([
    { name: "the first listed origin", origin: "https://cw.example.com", allowed: true },
    { name: "a later origin written after a space", origin: "http://localhost:8788", allowed: true },
    { name: "an unlisted origin", origin: "https://other.example.com", allowed: false },
    { name: "a listed host with another scheme", origin: "http://cw.example.com", allowed: false },
    { name: "a listed origin with a trailing slash", origin: "https://cw.example.com/", allowed: false },
    { name: "the opaque null origin", origin: "null", allowed: false },
    { name: "a missing Origin header", origin: null, allowed: false },
  ])("decides $name: $allowed", ({ origin, allowed }) => {
    expect(originAllowed(request(origin), LIST)).toBe(allowed);
  });

  it.each([
    { name: "empty", list: "" },
    { name: "only commas and spaces", list: " , ," },
  ])("allows nothing when the list is $name", ({ list }) => {
    expect(originAllowed(request("https://cw.example.com"), list)).toBe(false);
  });
});

describe("isOriginList", () => {
  it.each([
    { name: "one https origin", list: "https://cw.example.com", valid: true },
    { name: "origins with spaces after commas", list: LIST, valid: true },
    { name: "an empty list", list: "", valid: false },
    { name: "only commas and spaces", list: " , ,", valid: false },
    { name: "an empty middle entry", list: "https://cw.example.com,,http://localhost:8788", valid: false },
    { name: "a trailing comma", list: "https://cw.example.com,", valid: false },
    { name: "a trailing slash", list: "https://cw.example.com/", valid: false },
    { name: "no scheme", list: "cw.example.com", valid: false },
    { name: "a path", list: "https://cw.example.com/path", valid: false },
    { name: "credentials", list: "https://user:pass@cw.example.com", valid: false },
    { name: "an uppercase host", list: "https://CW.example.com", valid: false },
    { name: "a non-web scheme", list: "ws://cw.example.com", valid: false },
  ])("judges $name: $valid", ({ list, valid }) => {
    expect(isOriginList(list)).toBe(valid);
  });
});
