import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, renderCells, renderTape, type Props } from "../../../src/client/ui/dom";
import type { Words } from "../../../src/shared/morse";

class FakeNode {}

class FakeText extends FakeNode {
  constructor(readonly text: string) {
    super();
  }
}

class FakeElement extends FakeNode {
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners: string[] = [];
  className = "";
  children: FakeNode[] = [];

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  addEventListener(type: string): void {
    this.listeners.push(type);
  }

  append(...nodes: FakeNode[]): void {
    this.children.push(...nodes);
  }

  get textContent(): string {
    return this.children.map((child) => (child instanceof FakeText ? child.text : (child as FakeElement).textContent)).join("");
  }
}

beforeEach(() => {
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("document", {
    createElement: () => new FakeElement(),
    createTextNode: (text: string) => new FakeText(text),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("h", () => {
  it("applies a style object through the CSSOM, which default-src 'self' allows", () => {
    const el = h("div", { style: { color: "red" } }) as unknown as FakeElement;
    expect(el.style).toEqual({ color: "red" });
    expect(el.attributes.has("style")).toBe(false);
  });

  // The typecheck step fails if Props accepts either string again; the runtime check covers casts.
  type Accepted<T> = T extends Props ? true : false;
  const styleString: Accepted<{ style: string }> = false;
  const handlerString: Accepted<{ onclick: string }> = false;

  it.each([
    { name: "a style string would become a style attribute the CSP blocks", props: { style: "color: red" }, typed: styleString },
    { name: "a handler string would become an inline script attribute", props: { onclick: "go()" }, typed: handlerString },
  ])("$name", ({ props, typed }) => {
    expect(typed).toBe(false);
    expect(() => h("div", props as unknown as Props)).toThrow(TypeError);
  });
});

const ONE_SIS: Words = [[{ code: "---", text: "O" }, { code: "-.", text: "N" }], [{ code: "...", text: "S" }], [{ code: "..", text: "I" }]];

function describeNode(node: unknown): string {
  const el = node as FakeElement;
  return `${el.className}:${el.textContent}`;
}

function childrenOf(node: unknown): FakeNode[] {
  return (node as FakeElement).children;
}

describe("word breaks", () => {
  // Separators sit at the end of the earlier word so a wrapped line never opens on "/".
  it.each([
    { name: "a single word gets no separator", words: [ONE_SIS[0]], expected: [["cell:---O", "cell:-.N"]] },
    {
      name: "each break gets a separator cell with a real space for copying",
      words: ONE_SIS,
      expected: [["cell:---O", "cell:-.N", "cell sep:/ "], ["cell:...S", "cell sep:/ "], ["cell:..I"]],
    },
  ])("renderCells: $name", ({ words, expected }) => {
    const { el } = renderCells(words, "mask");
    expect(childrenOf(el).map((word) => childrenOf(word).map(describeNode))).toEqual(expected);
  });

  it("renderTape puts a tick between words only", () => {
    const { el } = renderTape(ONE_SIS);
    expect(childrenOf(el).map((c) => (c as FakeElement).className))
      .toEqual(["tape-g", "tape-g", "tape-sep", "tape-g", "tape-sep", "tape-g"]);
  });

  // The playback highlighter indexes these by glyph position, so a separator in either list shifts it a step per word.
  it("keeps separators out of the glyph lists the highlighter indexes", () => {
    const cells = renderCells(ONE_SIS, "stack").cells.map(describeNode);
    const tape = renderTape(ONE_SIS);
    expect(cells).toEqual(["cell:---O", "cell:-.N", "cell:...S", "cell:..I"]);
    expect(tape.groups).toEqual(childrenOf(tape.el).filter((c) => (c as FakeElement).className === "tape-g"));
  });
});
