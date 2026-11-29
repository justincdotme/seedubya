import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const configFile = fileURLToPath(new URL("../../../vite.config.ts", import.meta.url));
const builds = new Map<string, Promise<Map<string, string>>>();

function bundleOnce(mode: string): Promise<Map<string, string>> {
  let files = builds.get(mode);
  if (!files) builds.set(mode, (files = bundleFiles(mode)));
  return files;
}

async function bundleFiles(mode: string): Promise<Map<string, string>> {
  const result = await build({ configFile, mode, logLevel: "silent", build: { write: false } });
  const outputs = Array.isArray(result) ? result : [result];
  const decoder = new TextDecoder();
  const files = new Map<string, string>();
  for (const out of outputs) {
    if (!("output" in out)) throw new Error("unexpected watcher from build()");
    for (const file of out.output) {
      files.set(file.fileName, "code" in file ? file.code : typeof file.source === "string" ? file.source : decoder.decode(file.source));
    }
  }
  return files;
}

const bundleText = async (mode: string): Promise<string> => [...(await bundleOnce(mode)).values()].join("");

describe("client bundle", () => {
  it.each([
    { name: "the production build contains no mock backend", mode: "production", marker: "SEEDUBYA_MOCK_BACKEND", present: false },
    { name: "the production build contains no mock clock", mode: "production", marker: "SEEDUBYA_MOCK_CLOCK", present: false },
    { name: "the mock build carries the backend marker, so this check can see it", mode: "mock", marker: "SEEDUBYA_MOCK_BACKEND", present: true },
    { name: "the mock build carries the clock marker, so this check can see it", mode: "mock", marker: "SEEDUBYA_MOCK_CLOCK", present: true },
  ])("$name", async ({ mode, marker, present }) => {
    expect((await bundleText(mode)).includes(marker)).toBe(present);
  }, 120_000);

  // The SIL Open Font License requires the license to travel with the fonts.
  it.each([
    { name: "production ships the Barlow Condensed license", mode: "production", license: "OFL-BarlowCondensed.txt" },
    { name: "production ships the Courier Prime license", mode: "production", license: "OFL-CourierPrime.txt" },
    { name: "the mock build ships the Barlow Condensed license", mode: "mock", license: "OFL-BarlowCondensed.txt" },
    { name: "the mock build ships the Courier Prime license", mode: "mock", license: "OFL-CourierPrime.txt" },
  ])("$name", async ({ mode, license }) => {
    const source = await readFile(new URL(`../../../src/client/fonts/${license}`, import.meta.url), "utf8");
    expect((await bundleOnce(mode)).get(`fonts/${license}`)).toBe(source);
  }, 120_000);
});
