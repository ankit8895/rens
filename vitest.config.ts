import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": root,
      "server-only": fileURLToPath(
        new URL("./tests/helpers/server-only.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup-env.ts"],
    // The suites share one database (a remote Prisma Postgres by default), so
    // they run serially: concurrent suites contend for connections and the
    // delivery workers' leases. One worker is the documented baseline; a local
    // PostgreSQL can raise it once the shared pool is tuned.
    fileParallelism: false,
    // Generous because a remote round-trip is ~30ms and a suite makes hundreds;
    // the suites' own predicates poll far shorter, so this only bounds a hang.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
