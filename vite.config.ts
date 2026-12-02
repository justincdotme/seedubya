import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

// The SIL Open Font License requires each font's license to be served with it, and nothing imports the text files.
const FONT_LICENSES = ["OFL-BarlowCondensed.txt", "OFL-CourierPrime.txt"];
const fontLicenses: Plugin = {
  name: "font-licenses",
  generateBundle() {
    for (const name of FONT_LICENSES) {
      this.emitFile({ type: "asset", fileName: `fonts/${name}`, source: readFileSync(here(`./src/client/fonts/${name}`)) });
    }
  },
};

export default defineConfig(({ mode }) => {
  const mock = mode === "mock";
  return {
    root: here("./src/client"),
    // Vite must never read the maintainer's .env files.
    envDir: false,
    publicDir: false,
    plugins: [fontLicenses],
    resolve: {
      alias: {
        "#transport": here(mock ? "./src/client/mock/transport.ts" : "./src/client/net/real-transport.ts"),
        "#clock": here(mock ? "./src/client/mock/clock.ts" : "./src/client/clock.ts"),
      },
    },
    build: {
      outDir: here(mock ? "./dist-mock" : "./dist"),
      // The output folder sits outside root, where Vite will not empty it unless told to.
      emptyOutDir: true,
    },
    preview: { host: "127.0.0.1", port: 12346, strictPort: true },
  };
});
