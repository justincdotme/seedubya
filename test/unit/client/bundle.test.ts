import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const configFile = fileURLToPath(new URL("../../../vite.config.ts", import.meta.url));
const builds = new Map<string, Promise<string>>();

function bundleOnce(mode: string): Promise<string> {
  let text = builds.get(mode);
  if (!text) builds.set(mode, (text = bundleText(mode)));
  return text;
}

async function bundleText(mode: string): Promise<string> {
  const result = await build({ configFile, mode, logLevel: "silent", build: { write: false } });
  const outputs = Array.isArray(result) ? result : [result];
  const decoder = new TextDecoder();
  let text = "";
  for (const out of outputs) {
    if (!("output" in out)) throw new Error("unexpected watcher from build()");
    for (const file of out.output) {
      text += "code" in file ? file.code : typeof file.source === "string" ? file.source : decoder.decode(file.source);
    }
  }
  return text;
}

describe("client bundle", () => {
  it.each([
    { name: "the production build contains no mock backend", mode: "production", marker: "SEEDUBYA_MOCK_BACKEND", present: false },
    { name: "the production build contains no mock clock", mode: "production", marker: "SEEDUBYA_MOCK_CLOCK", present: false },
    { name: "the mock build carries the backend marker, so this check can see it", mode: "mock", marker: "SEEDUBYA_MOCK_BACKEND", present: true },
    { name: "the mock build carries the clock marker, so this check can see it", mode: "mock", marker: "SEEDUBYA_MOCK_CLOCK", present: true },
  ])("$name", async ({ mode, marker, present }) => {
    expect((await bundleOnce(mode)).includes(marker)).toBe(present);
  }, 120_000);
});
