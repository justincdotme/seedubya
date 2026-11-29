import { describe, expect, it } from "vitest";
import { experimental_readRawConfig } from "wrangler";

const read = (config: string) => experimental_readRawConfig({ config }).rawConfig;

describe("wrangler.test.jsonc", () => {
  it("matches wrangler.jsonc apart from secrets", () => {
    const { secrets, ...deployed } = read("wrangler.jsonc");
    expect(secrets?.required).toHaveLength(6);
    expect(read("wrangler.test.jsonc")).toEqual(deployed);
  });
});
