import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const appDirectory = join(process.cwd(), "app");

function appSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return appSourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

/**
 * Privileged operator interfaces. None may be imported or named from `app/`,
 * which is the browser-reachable surface: redrive is operator-only server-side
 * work, the inspection reads deliberately avoid content but expose all
 * Recipients' failure state, and the audit read exposes every operator's
 * actions. Exposing any of them from an entrypoint would put a privileged
 * control behind an ordinary user session.
 */
const PRIVILEGED_SYMBOLS = [
  "redriveTerminalDelivery",
  "getOperationalMetrics",
  "listTerminalFailures",
  "getEventDeliveryReport",
  "listOperatorActions",
];

describe("operator recovery boundary", () => {
  it("does not expose redrive or operator inspection through app code", () => {
    const browserEntrypoints = appSourceFiles(appDirectory).map((path) => ({
      path,
      source: readFileSync(path, "utf8"),
    }));

    expect(browserEntrypoints.length).toBeGreaterThan(0);

    for (const symbol of PRIVILEGED_SYMBOLS) {
      expect(
        browserEntrypoints
          .filter(({ source }) => source.includes(symbol))
          .map(({ path }) => path),
        `${symbol} is operator-only server-side work and must not be reachable from app/`,
      ).toEqual([]);
    }
  });
});
