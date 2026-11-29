import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The plugin otherwise copies .env into the test Worker; tests use only the bindings below.
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false";

export default defineConfig({
  // Vite inside Vitest must never read the maintainer's .env files either.
  envDir: false,
  test: {
    // Durable Object WebSocket tests cannot run in parallel workers; the pool reads maxWorkers from the root config.
    maxWorkers: 1,
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          include: ["test/unit/**/*.test.ts"],
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.test.jsonc" },
            miniflare: {
              bindings: {
                APP_ORIGINS: "https://cw.example.com",
                TEAM_DOMAIN: "https://access.example.com",
                POLICY_AUD: "test-aud",
                ADMIN_EMAILS: "you@example.com,dad@example.com",
                ONLINE_TIMEOUT_MINUTES: "10",
                ROOM_HISTORY_MAX: "200",
              },
            },
          }),
        ],
        test: {
          name: "workers",
          include: ["test/workers/**/*.test.ts"],
          // The plugin does not support Durable Object WebSockets with per-file storage isolation.
          isolate: false,
        },
      },
    ],
  },
});
