import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, type Props } from "../../../src/client/ui/dom";

type FakeElement = { style: Record<string, string>; attributes: Map<string, string>; listeners: string[] };

beforeEach(() => {
  vi.stubGlobal("document", {
    createElement: (): FakeElement & Record<string, unknown> => {
      const el = {
        style: {}, attributes: new Map<string, string>(), listeners: [] as string[],
        setAttribute(name: string, value: string) {
          el.attributes.set(name, value);
        },
        addEventListener(type: string) {
          el.listeners.push(type);
        },
        append() {},
      };
      return el;
    },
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
