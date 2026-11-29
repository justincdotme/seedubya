import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const configFile = fileURLToPath(new URL("../../../vite.config.ts", import.meta.url));
const MARKER = "SEEDUBYA_MOCK_BACKEND";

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
    { name: "the production build contains no mock backend", mode: "production", present: false },
    { name: "the mock build carries the marker, so this check can see it", mode: "mock", present: true },
  ])("$name", async ({ mode, present }) => {
    expect((await bundleText(mode)).includes(MARKER)).toBe(present);
  }, 120_000);
});
