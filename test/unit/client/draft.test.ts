import { describe, expect, it, vi } from "vitest";
import type { StreamSymbol } from "../../../src/client/keying/decoder";
import { Draft, type SkResult } from "../../../src/client/ui/draft";
import { MAX_CODE_LENGTH, isValidCode } from "../../../src/shared/code";

const SK = "...-.-";

function key(draft: Draft, code: string): void {
  for (const symbol of code) draft.addSymbol(symbol as StreamSymbol);
  draft.addSymbol(" ");
}

function textDraft(): Draft {
  return new Draft({ streaming: false });
}

function cwDraft(): Draft {
  const draft = new Draft({ streaming: false });
  draft.setMode("cw");
  return draft;
}

// The code a listener decodes from what was streamed: a space ends a glyph and / breaks a word.
function heard(sent: string[]): string {
  return sent.join("").replaceAll("/", " / ").split(/\s+/).filter((token) => token !== "").join(" ");
}

function streamingDraft(): { draft: Draft; sent: string[] } {
  const sent: string[] = [];
  const draft = new Draft({
    streaming: true,
    onSymbols: (symbols) => {
      sent.push(symbols);
    },
  });
  return { draft, sent };
}

describe("the draft as the single source of truth", () => {
  it("derives words, code, count and the text box from typed text", () => {
    const onChange = vi.fn();
    const draft = new Draft({ streaming: false, onChange });
    draft.setText("hi <ar>");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(draft.text).toBe("hi <ar>");
    expect(draft.count()).toBe(3);
    expect(draft.words.flat().map((glyph) => glyph.text)).toEqual(["H", "I", "<AR>"]);
    expect(draft.message()).toEqual({ code: ".... .. / .-.-.", text: "HI <AR>" });
  });

  it("derives the reading and the code of keyed input", () => {
    const draft = cwDraft();
    key(draft, "....");
    key(draft, "..");
    expect(draft.text).toBe("HI");
    draft.addSymbol("/");
    expect(draft.text).toBe("HI ");
    key(draft, ".-.-.");
    expect(draft.text).toBe("HI <AR>");
    expect(draft.count()).toBe(3);
    expect(draft.message()).toEqual({ code: ".... .. / .-.-.", text: null });
  });
});

describe("setMode", () => {
  it("keeps typed glyphs and their text when switching to CW", () => {
    const draft = textDraft();
    draft.setText("HI");
    expect(draft.setMode("cw")).toEqual({ ok: true });
    expect(draft.mode).toBe("cw");
    expect(draft.words[0]?.map((glyph) => glyph.text)).toEqual(["H", "I"]);
    expect(draft.text).toBe("HI");
  });

  it.each<[string, string, string]>([
    ["HI", ".... .. .", "HIE"],
    ["HI ", ".... .. / .", "HI E"],
  ])("joins a keyed glyph after %j as code %j", (typed, code, text) => {
    const draft = textDraft();
    draft.setText(typed);
    draft.setMode("cw");
    key(draft, ".");
    expect(draft.message().code).toBe(code);
    expect(draft.text).toBe(text);
  });

  it("turns keyed glyphs into editable text when switching to TEXT", () => {
    const draft = cwDraft();
    key(draft, "....");
    key(draft, "..");
    draft.addSymbol("/");
    key(draft, ".-.-.");
    expect(draft.setMode("text")).toEqual({ ok: true });
    expect(draft.text).toBe("HI <AR>");
    expect(draft.message()).toEqual({ code: ".... .. / .-.-.", text: "HI <AR>" });
  });

  it("finishes a glyph still being keyed when switching to TEXT", () => {
    const draft = cwDraft();
    draft.addSymbol(".");
    draft.addSymbol("-");
    expect(draft.setMode("text")).toEqual({ ok: true });
    expect(draft.pending).toBe("");
    expect(draft.text).toBe("A");
  });

  it("refuses to switch to TEXT while a keyed glyph reads as ?", () => {
    const draft = cwDraft();
    key(draft, ".......");
    expect(draft.setMode("text")).toEqual({ ok: false, reason: "unreadable" });
    expect(draft.mode).toBe("cw");
    expect(draft.message().code).toBe(".......");
    draft.removeLast();
    expect(draft.setMode("text")).toEqual({ ok: true });
  });

  it("switches a keyed question mark to TEXT, since ? is a supported character", () => {
    const draft = cwDraft();
    key(draft, "....");
    key(draft, "..--..");
    expect(draft.setMode("text")).toEqual({ ok: true });
    expect(draft.text).toBe("H?");
    expect(draft.message()).toEqual({ code: ".... ..--..", text: "H?" });
  });

  it("finishes a glyph still being keyed before refusing the switch for it", () => {
    const draft = cwDraft();
    for (const symbol of ".......") draft.addSymbol(symbol as StreamSymbol);
    expect(draft.setMode("text")).toEqual({ ok: false, reason: "unreadable" });
    expect(draft.pending).toBe("");
    expect(draft.message().code).toBe(".......");
  });

  it.each<[string, string, string]>([
    ["HI #", "HI #", "HI E"],
    ["HI#", "HI#", "HIE"],
    ["HI <S1>", "HI <S1>", "HI E"],
    ["HI <S", "HI ", "HI E"],
    ["HI <S X", "HI ", "HI E"],
    ["HI <S X ", "HI ", "HI E"],
  ])("keeps the code keyed after %j when switching back to TEXT", (typed, shown, reading) => {
    const onChange = vi.fn();
    const draft = new Draft({ streaming: false, onChange });
    draft.setText(typed);
    onChange.mockClear();
    draft.setMode("cw");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(draft.text).toBe(shown);
    key(draft, ".");
    const keyed = draft.message().code;
    expect(draft.setMode("text")).toEqual({ ok: true });
    expect(draft.message()).toEqual({ code: keyed, text: reading });
  });

  it("can end typed text once the switch to CW drops its unclosed prosign", () => {
    const draft = textDraft();
    draft.setText("HI <S");
    draft.setMode("cw");
    expect(draft.errors).toEqual([]);
    expect(draft.canEnd()).toBe(true);
  });

  it("keeps typed errors after switching to CW, where they still block <SK>", () => {
    const draft = textDraft();
    draft.setText("HI #");
    expect(draft.setMode("cw")).toEqual({ ok: true });
    expect(draft.errors.map((error) => error.reason)).toEqual(["unsupported"]);
    key(draft, SK);
    expect(draft.ended).toBe(false);
    expect(draft.pressSK()).toBe("invalid");
  });
});

describe("removeLast", () => {
  it("removes the glyph being keyed, then the last finished glyph", () => {
    const draft = cwDraft();
    key(draft, ".-");
    draft.addSymbol("-");
    draft.addSymbol(".");
    draft.removeLast();
    expect(draft.pending).toBe("");
    expect(draft.message().code).toBe(".-");
    draft.removeLast();
    expect(draft.count()).toBe(0);
  });

  it("keeps the word break when it removes the first glyph of a word", () => {
    const draft = cwDraft();
    key(draft, ".-");
    draft.addSymbol("/");
    key(draft, "-...");
    draft.removeLast();
    expect(draft.message().code).toBe(".-");
    key(draft, "-...");
    expect(draft.message().code).toBe(".- / -...");
  });

  it("removes typed glyphs, a prosign as one glyph", () => {
    const draft = textDraft();
    draft.setText("HI <AR>");
    draft.setMode("cw");
    draft.removeLast();
    expect(draft.text).toBe("HI ");
    expect(draft.count()).toBe(2);
    draft.removeLast();
    expect(draft.text).toBe("H");
  });

  it("drops a prosign it leaves unclosed in CW, so it cannot absorb the next keyed glyph", () => {
    const draft = textDraft();
    draft.setText("HI <S1 >");
    draft.setMode("cw");
    draft.removeLast();
    expect(draft.text).toBe("HI ");
    key(draft, ".");
    const keyed = draft.message().code;
    draft.setMode("text");
    expect(draft.message().code).toBe(keyed);
  });

  it("does nothing while streaming", () => {
    const { draft } = streamingDraft();
    draft.typeChar("e");
    draft.removeLast();
    expect(draft.text).toBe("E");
  });
});

describe("the 500 glyph limit", () => {
  it("refuses <SK> on typed text that already has 500 glyphs", () => {
    const draft = textDraft();
    draft.setText("E".repeat(500));
    expect(draft.canEnd()).toBe(false);
    expect(draft.pressSK()).toBe("limit");
    expect(draft.ended).toBe(false);
  });

  it("ends typed text at 499 glyphs with <SK> as the 500th", () => {
    const draft = textDraft();
    draft.setText("E".repeat(499));
    expect(draft.pressSK()).toBe("ended");
    expect(draft.count()).toBe(500);
  });

  it("reports typed <SK> past 500 glyphs as too long", () => {
    const draft = textDraft();
    draft.setText(`${"E".repeat(500)} <SK>`);
    expect(draft.ended).toBe(false);
    expect(draft.errors.map((error) => error.reason)).toContain("too_long");
  });

  it("accepts only <SK> when keying at 499 glyphs", () => {
    const draft = textDraft();
    draft.setText("E".repeat(499));
    draft.setMode("cw");
    key(draft, ".");
    expect(draft.count()).toBe(499);
    key(draft, SK);
    expect(draft.ended).toBe(true);
    expect(draft.count()).toBe(500);
  });

  it("accepts only <SK> when streaming typed text at 499 glyphs", () => {
    const { draft, sent } = streamingDraft();
    for (let i = 0; i < 499; i++) draft.typeChar("e");
    expect(draft.typeChar("e")).toBe("limit");
    expect([..."<SK>"].map((ch) => draft.typeChar(ch))).toEqual(["pending", "pending", "pending", "ok"]);
    expect(draft.ended).toBe(true);
    expect(sent[sent.length - 1]).toBe(`${SK} `);
    expect(sent).toHaveLength(500);
  });

  it("holds keyed symbols at 499 glyphs and sends only a whole <SK>", () => {
    const { draft, sent } = streamingDraft();
    for (let i = 0; i < 499; i++) draft.typeChar("e");
    draft.setMode("cw");
    sent.length = 0;
    key(draft, ".");
    expect(sent).toEqual([]);
    expect(draft.count()).toBe(499);
    key(draft, SK);
    expect(sent).toEqual([`${SK} `]);
    expect(draft.ended).toBe(true);
  });

  it("stores the word break listeners heard after a glyph refused at 499", () => {
    const { draft, sent } = streamingDraft();
    for (let i = 0; i < 499; i++) draft.typeChar("e");
    draft.setMode("cw");
    sent.length = 0;
    key(draft, ".");
    draft.addSymbol("/");
    draft.setMode("text");
    for (const ch of "<SK>") draft.typeChar(ch);
    expect(sent).toEqual(["/", `${SK} `]);
    expect(draft.message().code.slice(-10)).toBe(`. / ${SK}`);
  });
});

describe("the server's code length limit", () => {
  const DOLLAR = "...-..-";

  it.each<[string, string, boolean]>([
    ["399 $ words", `${"$ ".repeat(399)}<SK>`, true],
    ["400 $ words", `${"$ ".repeat(400)}<SK>`, false],
    ["499 $ in one word", `${"$".repeat(499)}<SK>`, true],
  ])("ends typed text with %s only when the server accepts its code", (_name, raw, ends) => {
    const draft = textDraft();
    draft.setText(raw);
    expect(draft.ended).toBe(ends);
    expect(isValidCode(draft.message().code)).toBe(ends);
  });

  it("refuses the <SK> control on typed text with no room left for it", () => {
    const draft = textDraft();
    draft.setText("$ ".repeat(400));
    expect(draft.tooLong()).toBe(true);
    expect(draft.canEnd()).toBe(false);
    expect(draft.pressSK()).toBe("limit");
    draft.setText("$ ".repeat(399));
    expect(draft.tooLong()).toBe(false);
    expect(draft.pressSK()).toBe("ended");
    expect(isValidCode(draft.message().code)).toBe(true);
  });

  it("refuses a streamed typed glyph only when it would leave no room for <SK>", () => {
    const { draft, sent } = streamingDraft();
    const typed = [..."$ ".repeat(400)].map((ch) => draft.typeChar(ch));
    expect(typed).toContain("limit");
    expect([..."<SK>"].map((ch) => draft.typeChar(ch))).toEqual(["pending", "pending", "pending", "ok"]);
    const { code } = draft.message();
    expect(draft.ended).toBe(true);
    expect(isValidCode(code)).toBe(true);
    expect(code.length + ` / ${DOLLAR}`.length).toBeGreaterThan(MAX_CODE_LENGTH);
    expect(heard(sent)).toBe(code);
  });

  it.each<[string, string[]]>([
    ["8-dit error signs in one word", Array<string>(500).fill("........")],
    ["8-dit error signs as separate words", Array<string>(500).fill("........ /")],
    ["50-dit runs without a letter pause", Array<string>(100).fill(".".repeat(50))],
    ["one runaway glyph", [".".repeat(5000)]],
  ])("ends keyed %s with a code the server accepts and streams only what it keeps", (_name, glyphs) => {
    const { draft, sent } = streamingDraft();
    draft.setMode("cw");
    for (const glyph of glyphs) {
      const [code = "", gap] = glyph.split(" ");
      key(draft, code);
      if (gap) draft.addSymbol("/");
    }
    key(draft, SK);
    const { code } = draft.message();
    expect(draft.ended).toBe(true);
    expect(isValidCode(code)).toBe(true);
    expect(heard(sent)).toBe(code);
  });
});

describe("pressSK", () => {
  it.each<[string, () => Draft, SkResult]>([
    ["an empty TEXT draft", textDraft, "empty"],
    ["an empty CW draft", cwDraft, "empty"],
    [
      "typed text with an error",
      () => {
        const draft = textDraft();
        draft.setText("A#");
        return draft;
      },
      "invalid",
    ],
    [
      "an unclosed prosign at the end",
      () => {
        const draft = textDraft();
        draft.setText("HI <S");
        return draft;
      },
      "invalid",
    ],
  ])("refuses %s", (_name, build, expected) => {
    const draft = build();
    const before = draft.text;
    expect(draft.pressSK()).toBe(expected);
    expect(draft.ended).toBe(false);
    expect(draft.text).toBe(before);
  });

  it.each<[string, (draft: Draft) => void, SkResult]>([
    [
      "a keyed <SK> on an empty draft",
      (draft) => {
        draft.setMode("cw");
        for (const symbol of SK) draft.addSymbol(symbol as StreamSymbol);
      },
      "empty",
    ],
    [
      "a keyed glyph past 500 typed glyphs",
      (draft) => {
        draft.setText("E".repeat(500));
        draft.setMode("cw");
        draft.addSymbol(".");
      },
      "limit",
    ],
  ])("reports the change when it discards %s", (_name, build, expected) => {
    const onChange = vi.fn();
    const draft = new Draft({ streaming: false, onChange });
    build(draft);
    onChange.mockClear();
    expect(draft.pressSK()).toBe(expected);
    expect(draft.pending).toBe("");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("reports the change when it drops an open prosign on an empty streaming draft", () => {
    const onChange = vi.fn();
    const draft = new Draft({ streaming: true, onChange });
    draft.typeChar("<");
    draft.typeChar("s");
    onChange.mockClear();
    expect(draft.pressSK()).toBe("empty");
    expect(draft.text).toBe("");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("does not report a change when it refuses an empty draft", () => {
    const onChange = vi.fn();
    const draft = new Draft({ streaming: false, onChange });
    expect(draft.pressSK()).toBe("empty");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ends the draft once and reports already after that", () => {
    const draft = textDraft();
    draft.setText("HI");
    expect(draft.pressSK()).toBe("ended");
    expect(draft.text).toBe("HI <SK>");
    expect(draft.pressSK()).toBe("already");
    expect(draft.pressSK()).toBe("already");
    expect(draft.count()).toBe(3);
  });

  it("completes a pending keyed <SK> without adding a second one", () => {
    const draft = cwDraft();
    key(draft, ".-");
    draft.addSymbol("/");
    for (const symbol of SK) draft.addSymbol(symbol as StreamSymbol);
    expect(draft.pressSK()).toBe("ended");
    expect(draft.message().code).toBe(".- / ...-.-");
  });

  it("ends the draft when a keyed <SK> glyph completes", () => {
    const draft = cwDraft();
    key(draft, ".-");
    draft.addSymbol("/");
    key(draft, SK);
    expect(draft.ended).toBe(true);
    expect(draft.pressSK()).toBe("already");
    expect(draft.message().code).toBe(".- / ...-.-");
  });

  it("does not end on S and K keyed as two glyphs", () => {
    const draft = cwDraft();
    key(draft, "...");
    key(draft, "-.-");
    expect(draft.ended).toBe(false);
  });

  it("does not keep a keyed <SK> on an empty draft", () => {
    const draft = cwDraft();
    key(draft, SK);
    expect(draft.ended).toBe(false);
    expect(draft.count()).toBe(0);
  });

  it.each<[string, boolean]>([
    ["HI <SK>", true],
    ["HI <VA>", true],
    ["TEST<SK>", true],
    ["<SK>", false],
    ["HI S K", false],
    ["<SK> HI", false],
  ])("typing %j ends the draft: %s", (raw, ended) => {
    const draft = textDraft();
    draft.setText(raw);
    expect(draft.ended).toBe(ended);
  });
});

describe("message text", () => {
  it.each<[string, (draft: Draft) => void, string | null]>([
    [
      "every glyph typed",
      (draft) => {
        draft.setText("hi");
      },
      "HI <SK>",
    ],
    [
      "typed text ended by the control in CW input",
      (draft) => {
        draft.setText("HI");
        draft.setMode("cw");
      },
      "HI <SK>",
    ],
    [
      "typed text followed by a keyed glyph",
      (draft) => {
        draft.setText("HI ");
        draft.setMode("cw");
        key(draft, ".");
      },
      null,
    ],
    [
      "keyed glyphs only",
      (draft) => {
        draft.setMode("cw");
        key(draft, "....");
      },
      null,
    ],
    [
      "keyed glyphs turned into text",
      (draft) => {
        draft.setMode("cw");
        key(draft, "....");
        key(draft, "..");
        draft.setMode("text");
      },
      "HI <SK>",
    ],
  ])("is present only when every glyph was typed: %s", (_name, build, expected) => {
    const draft = textDraft();
    build(draft);
    expect(draft.pressSK()).toBe("ended");
    expect(draft.message().text).toBe(expected);
  });
});

describe("reopen", () => {
  it("removes a typed <SK> from the text and accepts a new one", () => {
    const draft = textDraft();
    draft.setText("HI");
    draft.pressSK();
    draft.reopen();
    expect(draft.ended).toBe(false);
    expect(draft.text).toBe("HI");
    expect(draft.message().code).toBe(".... ..");
    expect(draft.pressSK()).toBe("ended");
    expect(draft.text).toBe("HI <SK>");
  });

  it("removes a typed <VA>", () => {
    const draft = textDraft();
    draft.setText("HI <VA>");
    draft.reopen();
    expect(draft.text).toBe("HI");
  });

  it("removes a keyed <SK>", () => {
    const draft = cwDraft();
    key(draft, ".-");
    key(draft, SK);
    draft.reopen();
    expect(draft.ended).toBe(false);
    expect(draft.message().code).toBe(".-");
  });

  it("removes the control's <SK> from a keyed draft", () => {
    const draft = cwDraft();
    key(draft, ".-");
    draft.pressSK();
    draft.reopen();
    expect(draft.message().code).toBe(".-");
    expect(draft.pressSK()).toBe("ended");
    expect(draft.message().code).toBe(".- / ...-.-");
  });
});

describe("streaming", () => {
  it("sends each typed character, a space as a word break and a prosign on its >", () => {
    const { draft, sent } = streamingDraft();
    expect([..."hi <sk>"].map((ch) => draft.typeChar(ch))).toEqual(["ok", "ok", "ok", "pending", "pending", "pending", "ok"]);
    expect(sent).toEqual([".... ", ".. ", "/", "...-.- "]);
    expect(draft.ended).toBe(true);
    expect(draft.text).toBe("HI <SK>");
    expect(draft.message()).toEqual({ code: ".... .. / ...-.-", text: "HI <SK>" });
  });

  it.each(["#", "\u0131", "\u00e9"])("refuses %j without changing the text", (ch) => {
    const { draft, sent } = streamingDraft();
    draft.typeChar("a");
    expect(draft.typeChar(ch)).toBe("unsupported");
    expect(draft.text).toBe("A");
    expect(sent).toEqual([".- "]);
  });

  it("drops an unsent prosign that cannot be completed", () => {
    const { draft, sent } = streamingDraft();
    draft.typeChar("<");
    expect(draft.typeChar("1")).toBe("unsupported");
    expect(draft.text).toBe("");
    draft.typeChar("<");
    draft.typeChar("a");
    expect(draft.typeChar(">")).toBe("unsupported");
    expect(draft.text).toBe("");
    expect(sent).toEqual([]);
  });

  it("sends one word break for a run of spaces", () => {
    const { draft, sent } = streamingDraft();
    draft.typeChar("a");
    draft.typeChar(" ");
    draft.typeChar(" ");
    expect(sent).toEqual([".- ", "/"]);
  });

  it("does not let typed text be replaced", () => {
    const { draft } = streamingDraft();
    draft.typeChar("a");
    draft.setText("");
    expect(draft.text).toBe("A");
  });

  it("sends the control's <SK> after a word break when a word is open", () => {
    const { draft, sent } = streamingDraft();
    draft.typeChar("h");
    draft.typeChar("i");
    expect(draft.pressSK()).toBe("ended");
    expect(sent).toEqual([".... ", ".. ", "/...-.- "]);
    expect(draft.text).toBe("HI <SK>");
  });

  it("sends keyed symbols as they happen and each break once", () => {
    const { draft, sent } = streamingDraft();
    draft.setMode("cw");
    for (const symbol of [".", "-", " ", " ", "/", "/"] as const) draft.addSymbol(symbol);
    expect(sent).toEqual([".", "-", " ", "/"]);
  });

  it("drops an open prosign on the switch to CW and keeps the keyed code on the switch back", () => {
    const { draft, sent } = streamingDraft();
    for (const ch of "HI <S") draft.typeChar(ch);
    draft.setMode("cw");
    expect(draft.text).toBe("HI ");
    expect(sent).toEqual([".... ", ".. ", "/"]);
    key(draft, ".");
    expect(draft.setMode("text")).toEqual({ ok: true });
    expect(draft.message()).toEqual({ code: ".... .. / .", text: "HI E" });
    expect(sent).toEqual([".... ", ".. ", "/", ".", " "]);
  });

  it("sends the break of a glyph still being keyed once when switching to TEXT", () => {
    const { draft, sent } = streamingDraft();
    draft.setMode("cw");
    draft.addSymbol(".");
    draft.addSymbol("-");
    draft.setMode("text");
    draft.addSymbol(" ");
    expect(sent).toEqual([".", "-", " "]);
    expect(draft.text).toBe("A");
  });
});

describe("an unclosed < while typing", () => {
  it.each<[string, boolean]>([
    ["HI <S", false],
    ["HI <S X", true],
  ])("reports %j as an error: %s", (raw, reported) => {
    const draft = textDraft();
    draft.setText(raw);
    expect(draft.errors.length > 0).toBe(reported);
  });
});
