import { describe, expect, it } from "vitest";
import {
  MSG_MAX_BYTES,
  SYM_MAX_BYTES,
  isValidTx,
  parseClientFrame,
  parseServerFrame,
} from "../../../src/shared/protocol";
import type { ServerFrame } from "../../../src/shared/protocol";

const tx = "k3f9a1b2";

// Pads a frame to an exact character count so the only difference between two fixtures is bytes per character.
function padded(prefix: string, pad: string, chars: number): string {
  return `${prefix}${pad.repeat(chars - prefix.length - 2)}"}`;
}

const symPrefix = `{"t":"sym","tx":"${tx}","s":".","p":"`;
const msgPrefix = `{"t":"msg","tx":"${tx}","code":"...-.-","text":"`;

describe("isValidTx", () => {
  it.each([
    { name: "eight characters", value: "k3f9a1b2" },
    { name: "sixteen characters", value: "a".repeat(16) },
    { name: "twelve digits and letters", value: "0123456789ab" },
  ])("accepts $name", ({ value }) => {
    expect(isValidTx(value)).toBe(true);
  });

  it.each([
    { name: "seven characters", value: "k3f9a1b" },
    { name: "seventeen characters", value: "a".repeat(17) },
    { name: "uppercase letters", value: "K3F9A1B2" },
    { name: "a dash", value: "k3f9-a1b" },
    { name: "a trailing space", value: "k3f9a1b2 " },
    { name: "a number", value: 12345678 },
    { name: "null", value: null },
  ])("refuses $name", ({ value }) => {
    expect(isValidTx(value)).toBe(false);
  });
});

describe("parseClientFrame", () => {
  it.each([
    { name: "a sym frame", raw: `{"t":"sym","tx":"${tx}","s":".- "}`, frame: { t: "sym", tx, s: ".- " } },
    { name: "a sym frame with a word break", raw: `{"t":"sym","tx":"${tx}","s":".- /"}`, frame: { t: "sym", tx, s: ".- /" } },
    {
      name: "a sym frame of 64 symbols",
      raw: `{"t":"sym","tx":"${tx}","s":"${".".repeat(64)}"}`,
      frame: { t: "sym", tx, s: ".".repeat(64) },
    },
    {
      name: "a keyed msg frame",
      raw: `{"t":"msg","tx":"${tx}","code":".- / ...-.-","text":null}`,
      frame: { t: "msg", tx, code: ".- / ...-.-", text: null },
    },
    {
      name: "a typed msg frame",
      raw: `{"t":"msg","tx":"${tx}","code":".- / ...-.-","text":"A <SK>"}`,
      frame: { t: "msg", tx, code: ".- / ...-.-", text: "A <SK>" },
    },
    {
      name: "a msg frame whose code the Station will refuse",
      raw: `{"t":"msg","tx":"${tx}","code":"..  .","text":null}`,
      frame: { t: "msg", tx, code: "..  .", text: null },
    },
    {
      name: "a sym frame with sender fields stripped",
      raw: `{"t":"sym","tx":"${tx}","s":".","c":"q7","from":3,"d":"Phone"}`,
      frame: { t: "sym", tx, s: "." },
    },
  ])("parses $name", ({ raw, frame }) => {
    expect(parseClientFrame(raw)).toStrictEqual(frame);
  });

  it.each([
    { name: "ping", raw: "ping" },
    { name: "text that is not JSON", raw: "not json" },
    { name: "truncated JSON", raw: "{" },
    { name: "a JSON array", raw: "[]" },
    { name: "JSON null", raw: "null" },
    { name: "a JSON number", raw: "42" },
    { name: "a JSON string", raw: '"sym"' },
    { name: "a missing t", raw: `{"tx":"${tx}","s":"."}` },
    { name: "an unknown t", raw: `{"t":"hello","tx":"${tx}","s":"."}` },
    { name: "a server-only t", raw: `{"t":"err","tx":"${tx}","error":"invalid"}` },
    { name: "a missing tx", raw: '{"t":"sym","s":"."}' },
    { name: "a short tx", raw: '{"t":"sym","tx":"short","s":"."}' },
    { name: "an uppercase tx", raw: '{"t":"sym","tx":"K3F9A1B2","s":"."}' },
    { name: "a numeric tx", raw: '{"t":"sym","tx":12345678,"s":"."}' },
    { name: "empty symbols", raw: `{"t":"sym","tx":"${tx}","s":""}` },
    { name: "65 symbols", raw: `{"t":"sym","tx":"${tx}","s":"${".".repeat(65)}"}` },
    { name: "a letter in the symbols", raw: `{"t":"sym","tx":"${tx}","s":".x"}` },
    { name: "a newline in the symbols", raw: `{"t":"sym","tx":"${tx}","s":".-\\n"}` },
    { name: "numeric symbols", raw: `{"t":"sym","tx":"${tx}","s":1}` },
    { name: "missing symbols", raw: `{"t":"sym","tx":"${tx}"}` },
    { name: "a msg without code", raw: `{"t":"msg","tx":"${tx}","text":null}` },
    { name: "a msg with a numeric code", raw: `{"t":"msg","tx":"${tx}","code":1,"text":null}` },
    { name: "a msg without text", raw: `{"t":"msg","tx":"${tx}","code":"...-.-"}` },
    { name: "a msg with numeric text", raw: `{"t":"msg","tx":"${tx}","code":"...-.-","text":0}` },
  ])("refuses $name", ({ raw }) => {
    expect(parseClientFrame(raw)).toBeNull();
  });

  describe("size limits in bytes", () => {
    const symAscii = padded(symPrefix, "e", SYM_MAX_BYTES);
    const symWide = padded(symPrefix, "\u00e9", SYM_MAX_BYTES);
    const symOver = padded(symPrefix, "e", SYM_MAX_BYTES + 1);
    const msgAscii = padded(msgPrefix, "e", MSG_MAX_BYTES);
    const msgWide = padded(msgPrefix, "\u00e9", MSG_MAX_BYTES);
    const msgOver = padded(msgPrefix, "e", MSG_MAX_BYTES + 1);

    it("builds fixtures with the intended character counts", () => {
      expect([symAscii.length, symWide.length, symOver.length]).toEqual([256, 256, 257]);
      expect([msgAscii.length, msgWide.length, msgOver.length]).toEqual([8192, 8192, 8193]);
    });

    it.each([
      { name: "a sym frame of exactly 256 ASCII bytes", raw: symAscii, accepted: true },
      { name: "a sym frame of 256 characters but more than 256 bytes", raw: symWide, accepted: false },
      { name: "a sym frame of 257 bytes", raw: symOver, accepted: false },
      { name: "a msg frame of exactly 8192 ASCII bytes", raw: msgAscii, accepted: true },
      { name: "a msg frame of 8192 characters but more than 8192 bytes", raw: msgWide, accepted: false },
      { name: "a msg frame of 8193 bytes", raw: msgOver, accepted: false },
    ])("$name is accepted: $accepted", ({ raw, accepted }) => {
      expect(parseClientFrame(raw) !== null).toBe(accepted);
    });
  });
});

describe("parseServerFrame", () => {
  const valid: { name: string; frame: ServerFrame }[] = [
    {
      name: "hello",
      frame: { t: "hello", you: 7, self: "q7", room: [{ c: "q7", u: 7, d: "Phone" }, { c: "m2", u: 9, d: "" }] },
    },
    { name: "an empty room", frame: { t: "room", room: [] } },
    { name: "room", frame: { t: "room", room: [{ c: "q7", u: 7, d: "Phone" }] } },
    { name: "sym", frame: { t: "sym", c: "m2", from: 9, d: "", tx, s: ".- " } },
    {
      name: "msg",
      frame: { t: "msg", c: "m2", from: 9, d: "", tx, id: 412, code: ".- / ...-.-", text: null, at: 1764300000000 },
    },
    {
      name: "typed msg",
      frame: { t: "msg", c: "m2", from: 9, d: "Phone", tx, id: 413, code: ".- / ...-.-", text: "A <SK>", at: 1764300000000 },
    },
    { name: "err with a field", frame: { t: "err", tx, error: "invalid", field: "code" } },
    { name: "err without a field", frame: { t: "err", tx, error: "rate_limited" } },
  ];

  it.each(valid)("parses $name", ({ frame }) => {
    expect(parseServerFrame(JSON.stringify(frame))).toStrictEqual(frame);
  });

  it("drops unknown fields", () => {
    expect(parseServerFrame('{"t":"room","room":[{"c":"q7","u":7,"d":"","x":1}],"y":2}')).toStrictEqual({
      t: "room",
      room: [{ c: "q7", u: 7, d: "" }],
    });
  });

  it.each([
    { name: "pong", raw: "pong" },
    { name: "text that is not JSON", raw: "{oops" },
    { name: "an unknown t", raw: '{"t":"bye"}' },
    { name: "hello with a room entry missing d", raw: '{"t":"hello","you":7,"self":"q7","room":[{"c":"q7","u":7}]}' },
    { name: "hello with a string user id", raw: '{"t":"hello","you":"7","self":"q7","room":[]}' },
    { name: "room that is not a list", raw: '{"t":"room","room":{}}' },
    { name: "sym with a bad tx", raw: '{"t":"sym","c":"m2","from":9,"d":"","tx":"K3F9A1B2","s":"."}' },
    { name: "sym with bad symbols", raw: `{"t":"sym","c":"m2","from":9,"d":"","tx":"${tx}","s":"abc"}` },
    { name: "sym without c", raw: `{"t":"sym","from":9,"d":"","tx":"${tx}","s":"."}` },
    {
      name: "msg without at",
      raw: `{"t":"msg","c":"m2","from":9,"d":"","tx":"${tx}","id":412,"code":"...-.-","text":null}`,
    },
    {
      name: "msg with a fractional id",
      raw: `{"t":"msg","c":"m2","from":9,"d":"","tx":"${tx}","id":4.5,"code":"...-.-","text":null,"at":1}`,
    },
    {
      name: "msg with numeric text",
      raw: `{"t":"msg","c":"m2","from":9,"d":"","tx":"${tx}","id":412,"code":"...-.-","text":0,"at":1}`,
    },
    { name: "err with an unknown code", raw: `{"t":"err","tx":"${tx}","error":"teapot"}` },
    { name: "err with a numeric field", raw: `{"t":"err","tx":"${tx}","error":"invalid","field":3}` },
    { name: "err without tx", raw: '{"t":"err","error":"invalid"}' },
  ])("refuses $name", ({ raw }) => {
    expect(parseServerFrame(raw)).toBeNull();
  });
});
