import { describe, expect, it } from "vitest";
import { parseRoute } from "../../../src/client/route";

describe("parseRoute", () => {
  it.each([
    { name: "empty hash opens the inbox", hash: "", want: { name: "inbox", overlay: null } },
    { name: "sent list", hash: "#/sent", want: { name: "sent" } },
    { name: "people", hash: "#/people", want: { name: "people" } },
    { name: "open message", hash: "#/message/406", want: { name: "message", id: 406, from: null } },
    { name: "open message keeps the Sent tab", hash: "#/message/398?from=sent", want: { name: "message", id: 398, from: "sent" } },
    { name: "message without a numeric id falls back to the inbox", hash: "#/message/abc", want: { name: "inbox", id: null } },
    { name: "write with no recipient", hash: "#/write", want: { name: "write", to: null } },
    { name: "write with a preselected recipient", hash: "#/write/9", want: { name: "write", to: 9 } },
    { name: "reply", hash: "#/reply/406", want: { name: "reply", id: 406 } },
    { name: "live room", hash: "#/live", want: { name: "live" } },
    { name: "live room list on a phone", hash: "#/live/room", want: { name: "live-room" } },
    { name: "mock connection variant is still the live room", hash: "#/live?conn=stopped", want: { name: "live" } },
    { name: "settings", hash: "#/settings", want: { name: "settings", overlay: "settings", tip: false } },
    { name: "settings with the nickname tooltip", hash: "#/settings/nickname", want: { name: "settings", overlay: "settings", tip: true } },
    { name: "calibration wizard", hash: "#/settings/calibrate", want: { name: "settings", overlay: "calibrate" } },
    { name: "reference sheet", hash: "#/help", want: { name: "help", overlay: "help" } },
    { name: "welcome state", hash: "#/welcome", want: { name: "welcome" } },
    { name: "not invited state", hash: "#/not-invited", want: { name: "not-invited" } },
    { name: "session expired state", hash: "#/session-expired", want: { name: "session-expired" } },
    { name: "unknown route opens the inbox", hash: "#/nowhere", want: { name: "inbox" } },
  ])("$name", ({ hash, want }) => {
    expect(parseRoute(hash)).toMatchObject(want);
  });
});
