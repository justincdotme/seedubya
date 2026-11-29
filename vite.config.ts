import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ mode }) => {
  const mock = mode === "mock";
  return {
    root: here("./src/client"),
    // Vite must never read the maintainer's .env files.
    envDir: false,
    publicDir: false,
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
