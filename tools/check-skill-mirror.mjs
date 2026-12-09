#!/usr/bin/env node
/**
 * Fails when `.claude/skills` and `.agents/skills` are not byte-identical.
 *
 * `AGENTS.md` promises the mirror, and several harnesses read only `.agents/`.
 * Nothing verified it, so a skill edit could land in one tree and silently
 * diverge in the other.
 *
 *   node tools/check-skill-mirror.mjs
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const CANONICAL = join(ROOT, ".claude", "skills");
const MIRROR = join(ROOT, ".agents", "skills");

/** Every file under `directory`, as repo-relative POSIX paths. */
function filesUnder(directory) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) found.push(relative(directory, path).split(sep).join("/"));
    }
  };
  walk(directory);
  return found.sort();
}

function digest(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

let hasProblems = false;

for (const [label, directory] of [
  ["canonical", CANONICAL],
  ["mirror", MIRROR],
]) {
  try {
    if (!statSync(directory).isDirectory()) throw new Error("not a directory");
  } catch {
    console.error(`missing skill tree: ${label} (${directory})`);
    process.exit(1);
  }
}

const canonicalFiles = new Set(filesUnder(CANONICAL));
const mirrorFiles = new Set(filesUnder(MIRROR));

for (const path of canonicalFiles) {
  if (!mirrorFiles.has(path)) {
    console.error(`only in .claude/skills: ${path}`);
    hasProblems = true;
  } else if (digest(join(CANONICAL, path)) !== digest(join(MIRROR, path))) {
    console.error(`differs between trees: ${path}`);
    hasProblems = true;
  }
}
for (const path of mirrorFiles) {
  if (!canonicalFiles.has(path)) {
    console.error(`only in .agents/skills: ${path}`);
    hasProblems = true;
  }
}

if (hasProblems) {
  console.error(
    "\nThe two skill trees must be byte-identical. Copy the canonical tree over" +
      " the mirror:\n  cp -r .claude/skills/. .agents/skills/",
  );
  process.exit(1);
}

console.log(`skill mirror is identical (${canonicalFiles.size} files)`);
