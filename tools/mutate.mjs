#!/usr/bin/env node
/**
 * Flips source text red, so a test can be proven capable of failing.
 *
 *   node tools/mutate.mjs <file> <find> <replace>   apply one exact substitution
 *   node tools/mutate.mjs <file> --restore          put the original back
 *   node tools/mutate.mjs <file> --status           report applied / clean
 *
 * Exact-string matching, not a regex: `find` containing `\r?\n` or `$1` is
 * matched literally, which is the footgun a shell `-replace` walks into. A
 * `find` that does not occur exactly once is an error, never a partial edit.
 * The backup lives beside the target as `<file>.mutation.bak`, so `--restore`
 * works from any later process and a killed run leaves a recoverable file.
 */
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const [, , fileArg, find, replace] = process.argv;

if (!fileArg) {
  console.error("usage: node tools/mutate.mjs <file> <find> <replace> | --restore | --status");
  process.exit(2);
}

const file = resolve(fileArg);
const backup = `${file}.mutation.bak`;

if (find === "--restore") {
  if (!existsSync(backup)) {
    console.error(`no backup to restore: ${backup}`);
    process.exit(1);
  }
  writeFileSync(file, readFileSync(backup));
  rmSync(backup);
  console.log(`restored ${file}`);
  process.exit(0);
}

if (find === "--status") {
  if (existsSync(backup)) {
    console.log(`MUTATED  ${file} (restore with --restore)`);
    process.exit(1);
  }
  console.log(`clean    ${file}`);
  process.exit(0);
}

if (find === undefined || replace === undefined) {
  console.error("usage: node tools/mutate.mjs <file> <find> <replace>");
  process.exit(2);
}

if (existsSync(backup)) {
  console.error(
    `refusing: ${backup} exists, so a mutation is already applied.\n` +
      `Run \`node tools/mutate.mjs ${fileArg} --restore\` first.`,
  );
  process.exit(1);
}

const source = readFileSync(file, "utf8");
const first = source.indexOf(find);
if (first === -1) {
  console.error(`refusing: find text does not occur in ${file}\n` + `  find: ${JSON.stringify(find)}`);
  process.exit(1);
}
const second = source.indexOf(find, first + find.length);
if (second !== -1) {
  console.error(
    `refusing: find text occurs more than once in ${file}` +
      ` (positions ${first} and ${second}); make it unambiguous.`,
  );
  process.exit(1);
}

writeFileSync(backup, source);
// Slice rather than `String.replace`, so `$&`/`$1` in the replacement text stay literal.
writeFileSync(file, source.slice(0, first) + replace + source.slice(first + find.length));
console.log(`mutated  ${file} (restore with: node tools/mutate.mjs ${fileArg} --restore)`);
