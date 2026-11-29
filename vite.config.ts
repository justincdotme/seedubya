import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ mode }) => {
  const mock = mode === "mock";
  return {
    root: "src/client",
    // Vite must never read the maintainer's .env files.
    envDir: false,
    build: {
      outDir: fromRoot(mock ? "./dist-mock" : "./dist"),
      // The output folder sits outside root, where Vite will not empty it unless told to.
      emptyOutDir: true,
    },
    resolve: {
      alias: {
        "#transport": fromRoot(mock ? "./src/client/mock/transport.ts" : "./src/client/net/real-transport.ts"),
        "#clock": fromRoot(mock ? "./src/client/mock/clock.ts" : "./src/client/clock.ts"),
      },
    },
  };
});
