import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Repo-wide checks that no linter, typecheck, or database suite can express.
 * They read source, so they run in milliseconds and need no `DATABASE_URL`;
 * `npm run check:guards` and the pre-commit hook run this file.
 *
 * Each rule below encodes a mistake that has already happened in this repo.
 */

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|mts)$/.test(entry.name) ? [path] : [];
  });
}

function repoRelative(path: string): string {
  return relative(process.cwd(), path).split("\\").join("/");
}

const testsDirectory = join(process.cwd(), "tests");
const srcDirectory = join(process.cwd(), "src");
const testFiles = sourceFiles(testsDirectory).map((path) => ({
  path: repoRelative(path),
  source: readFileSync(path, "utf8"),
}));

/**
 * Everything a documented identifier may name: shipped code, tests, migrations.
 * This guard file is excluded for the same reason it is excluded from
 * `scannedTests` below: it quotes the stale names its own comments describe.
 */
const implementationSource = [
  ...sourceFiles(srcDirectory),
  ...sourceFiles(join(process.cwd(), "app")),
  ...sourceFiles(testsDirectory),
  ...sourceFiles(join(process.cwd(), "migrations")),
]
  .filter((path) => repoRelative(path) !== "tests/guards/test-hygiene.test.ts")
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");

const adrDirectory = join(process.cwd(), "docs", "adr");
const adrFiles = readdirSync(adrDirectory, { withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.md$/.test(entry.name))
  .map((entry) => {
    const path = join(adrDirectory, entry.name);
    return { path: repoRelative(path), source: readFileSync(path, "utf8") };
  });

/**
 * An identifier a design doc names: a backticked `snake_case` token, which is
 * how an ADR writes a status code, an audit outcome, a Postgres function, or a
 * channel name. A camelCase symbol is prose, not a contract; a SQL table name
 * is written `Recipient` and carries no underscore.
 */
const DOCUMENTED_IDENTIFIER = /`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g;

/**
 * Known doc identifiers with no code occurrence, each with the reason the name
 * lives only in prose. Prefer renaming the code to match the doc; the list is
 * the debt, not the rule.
 */
const DOCUMENTED_IDENTIFIER_BASELINE = new Set<string>([]);

// One copy of each banned pattern, joined from fragments so this file never
// matches its own scan (a fixture written as a literal would flag itself).
const RESOLVES_DEFINED = ["\\.resolves\\.", "toBeDefined", "\\(\\)"].join("");
const RAW_READ = [
  "db\\.orm\\.public\\.",
  "(?:EventRecipientDelivery|ProductEventOutbox)",
  "\\s*\\.select",
].join("");

/**
 * Scanned files. This guard file itself is excluded: it necessarily spells the
 * banned patterns out, and its own fixtures would otherwise flag it.
 */
const scannedTests = testFiles.filter(
  ({ path }) => path !== "tests/guards/test-hygiene.test.ts",
);

/**
 * Known read-site exceptions, each with the reason it cannot use a seam.
 * Prefer fixing the test to adding an entry here; the list is the debt, not the
 * rule.
 */
const RAW_READ_BASELINE = new Set([
  // Asserts what the deduplication record *stores* (a keyed digest and its
  // version). That is the digest contract itself, not delivery state, so no
  // delivery seam covers it.
  "tests/integration/publish-contract.test.ts",
]);

describe("test hygiene", () => {
  it("never asserts a promise resolves to a defined value", () => {
    // A function's own return type makes `.toBeDefined()` on its resolved value
    // un-falsifiable: no behaviour change can make it fail. The plain form
    // (`expect(x).toBeDefined()`) stays legal: it catches an empty-array
    // destructure, which a type cannot.
    //
    // `recipient-lifecycle.test.ts` shipped two of these in a commit labelled
    // "address review", after the review had removed the same defect.
    const pattern = new RegExp(RESOLVES_DEFINED);
    const offenders = scannedTests.filter(({ source }) => pattern.test(source));

    expect(
      offenders.map(({ path }) => path),
      "a promise is never undefined when it resolves, so `.resolves.toBeDefined()` " +
        "cannot fail; assert the value it resolves to, or that the call resolves",
    ).toEqual([]);
  });

  it("reads delivery state through the seam, not by reading the tables", () => {
    // `getEventDeliveryState` / `getEventContent` / `getDeliveryOutcome` are the
    // documented read seams (CODING_STANDARDS.md, "Tests"). A `.select` on the
    // tables couples a test to the schema, so a refactor breaks it while
    // behaviour is unchanged. Writes in setup are fine and stay legal: seeding
    // a crash state or deleting a row needs the table. `tests/helpers/` is
    // allowlisted because cleanup and seeding only ever write.
    //
    // This pattern was fixed in review and then reintroduced by the next
    // session's uncommitted work, which is why it is guarded here.
    const pattern = new RegExp(RAW_READ);
    const offenders = scannedTests
      .filter(({ path }) => !path.startsWith("tests/helpers/"))
      .filter(({ path }) => !RAW_READ_BASELINE.has(path))
      .filter(({ source }) => pattern.test(source));

    expect(
      offenders.map(({ path }) => path),
      "read durable delivery state through `getEventDeliveryState` / " +
        "`getEventContent` / `getDeliveryOutcome`, not the raw tables",
    ).toEqual([]);
  });

  it("finds the seams it scans for, so the rules cannot pass by matching nothing", () => {
    // Each rule's pattern is exercised once, so a typo in it fails here rather
    // than silently guarding nothing.
    expect(["a.resolves.", "toBeDefined", "()"].join("")).toMatch(
      new RegExp(RESOLVES_DEFINED),
    );
    expect(
      ["db.orm.public.", "EventRecipientDelivery", '\n      .select("id")'].join(""),
    ).toMatch(new RegExp(RAW_READ));
    expect(["`", "recipient_deleted", "`"].join("")).toMatch(
      new RegExp(DOCUMENTED_IDENTIFIER),
    );
    expect(testFiles.length).toBeGreaterThan(0);
    expect(sourceFiles(srcDirectory).length).toBeGreaterThan(0);
    expect(adrFiles.length).toBeGreaterThan(0);
  });

  it("names only identifiers that exist in the code", () => {
    // An ADR is binding: it is cited from CODING_STANDARDS.md, so a code name
    // it states is a contract the reviewer holds the code to. A rename that
    // leaves the doc stale then turns the ADR against the shipped behaviour.
    //
    // `docs/adr/0007` shipped a refusal outcome the code never used, then the
    // code was renamed and the doc was not, and two commits carried the stale
    // name — the review that renamed it missed the doc, and so did the next
    // one. A name the code never spells is drift in one direction or the other.
    const offenders = adrFiles.flatMap(({ path, source }) =>
      [...source.matchAll(DOCUMENTED_IDENTIFIER)]
        .map((match) => match[1])
        .filter((name) => !DOCUMENTED_IDENTIFIER_BASELINE.has(name))
        .filter((name) => !implementationSource.includes(name))
        .map((name) => `${path}: \`${name}\``),
    );

    expect(
      offenders,
      "an identifier a design doc names must occur in the code; a rename that " +
        "leaves the ADR stale makes a binding document contradict the shipped " +
        "behaviour",
    ).toEqual([]);
  });
});
