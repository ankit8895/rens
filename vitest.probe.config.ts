import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Runs a throwaway probe from `scratchpad/` with this repo's resolution rules,
 * so an agent can exercise a module without writing a test under `tests/` and
 * without hand-rolling a config. `scratchpad/` is ignored by Git, so a probe
 * here never reaches the suite.
 *
 *   npm run probe -- scratchpad/my-probe.test.ts
 *   npm run probe                          # every scratchpad probe
 */
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": root,
      // The real marker throws outside a React Server Component context; the
      // suite's stub is the same one `vitest.config.ts` uses.
      "server-only": fileURLToPath(
        new URL("./tests/helpers/server-only.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["scratchpad/**/*.test.ts"],
    setupFiles: ["tests/setup-env.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
