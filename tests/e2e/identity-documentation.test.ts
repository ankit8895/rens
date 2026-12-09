import { relative } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcDirectory = join(process.cwd(), "src");

/** A parameter name the standards treat as a caller-supplied identity. */
const USER_ID_PARAM = /\b(?:clerkUserId|recipientId|userId)\b/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.ts$/.test(entry.name) ? [path] : [];
  });
}

/**
 * The parameter list of every `export function` / `export async function` in
 * `source`, as raw text (so multi-line signatures are read whole rather than
 * guessed at). Walks to the matching `)` so a default value or a callback
 * parameter cannot end the list early.
 */
function exportedFunctionParams(source: string): string[] {
  const found: string[] = [];
  const declaration = /^export\s+(?:async\s+)?function\s+\w+\s*\(/gm;

  for (const match of source.matchAll(declaration)) {
    let depth = 1;
    let index = match.index + match[0].length;
    const start = index;
    while (index < source.length && depth > 0) {
      const character = source[index];
      if (character === "(") depth += 1;
      else if (character === ")") depth -= 1;
      index += 1;
    }
    found.push(source.slice(start, index - 1));
  }

  return found;
}

describe("server-only boundary: caller-supplied identity is documented", () => {
  it("every module taking a user ID states that the caller must supply a verified one", () => {
    const offenders = sourceFiles(srcDirectory)
      .map((path) => ({ path, source: readFileSync(path, "utf8") }))
      // Only the parameters, so a `recipientId` used inside a body does not count.
      .filter(({ source }) =>
        exportedFunctionParams(source).some((params) =>
          USER_ID_PARAM.test(params),
        ),
      )
      // The standards phrase it as a module-level contract, so the word may sit
      // in the module comment or in a function's JSDoc.
      .filter(({ source }) => !/\bverified\b/i.test(source))
      .map(({ path }) => relative(process.cwd(), path).split("\\").join("/"));

    expect(
      offenders,
      "these modules export a function taking a user ID but never say the caller " +
        "must pass a verified one; add the module contract (CODING_STANDARDS.md, " +
        "'Server-only boundaries')",
    ).toEqual([]);
  });

  it("finds the modules that do take a user ID, so the scan cannot silently match nothing", () => {
    const modules = sourceFiles(srcDirectory).filter((path) =>
      exportedFunctionParams(readFileSync(path, "utf8")).some((params) =>
        USER_ID_PARAM.test(params),
      ),
    );

    expect(modules.length).toBeGreaterThan(0);
  });
});
