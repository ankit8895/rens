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

describe("trusted publishing boundary", () => {
  it("does not expose the server-only publisher through app code", () => {
    const browserEntrypoints = appSourceFiles(appDirectory).map((path) => ({
      path,
      source: readFileSync(path, "utf8"),
    }));

    expect(browserEntrypoints.length).toBeGreaterThan(0);
    expect(
      browserEntrypoints.filter(({ source }) =>
        source.includes("publishProductEvent"),
      ),
    ).toEqual([]);
  });
});
