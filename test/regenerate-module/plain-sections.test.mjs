// Tests for content/skills/regenerate-module/scripts/plain-sections.mjs. The cases run in order.
//
// Note on expected/all.txt: the two blank lines after ***definitions*** are intended. Comment
// lines are dropped but the blank lines around them are not collapsed, so a `>` comment framed
// by blanks leaves both blanks behind. Harmless for callers; asserted so a future change to the
// blank-line buffering cannot pass unnoticed.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { FIXTURES, assertBytes, expected, harness, tempDir, write } from "./helpers.mjs";

const { run, testStdout, testExit } = harness("plain-sections.mjs");
const tmp = tempDir();

const SAMPLE = path.join(FIXTURES, "sample.plain");
const CRLF = path.join(FIXTURES, "sample-crlf.plain");
const SECOND = path.join(FIXTURES, "second.plain");
const EMPTY = path.join(FIXTURES, "no-sections.plain");
const MISSING = path.join(FIXTURES, "does-not-exist.plain");
// The two test sections live in a test plain file, never in a spec plain file.
const TEST_PLAIN = path.join(FIXTURES, "tests", "sample", "create-widget.plain");
const OLD_SYNTAX = path.join(FIXTURES, "old-syntax.plain");

// 1. Every section against its hand-authored expectation.
for (const section of ["defs", "impl-reqs", "test-reqs", "func-specs", "all"]) {
  testStdout(`section ${section}`, expected(section), section, SAMPLE);
}
for (const section of ["conf-tests", "acc-tests"]) {
  testStdout(`section ${section}`, expected(section), section, TEST_PLAIN);
}

// 2. Section aliases all resolve to the same body.
for (const alias of ["definitions", "DEFS", ":plainDefinitions:", "Definitions"]) {
  testStdout(`alias ${alias}`, expected("defs"), alias, SAMPLE);
}
testStdout("alias impl", expected("impl-reqs"), "impl", SAMPLE);
testStdout("alias implementation_reqs", expected("impl-reqs"), "implementation_reqs", SAMPLE);
testStdout('alias "acceptance tests"', expected("acc-tests"), "acceptance tests", TEST_PLAIN);
testStdout("alias :ConformanceTests:", expected("conf-tests"), ":ConformanceTests:", TEST_PLAIN);
testStdout("alias everything", expected("all"), "everything", SAMPLE);

// 3. CRLF input yields byte-identical output to the LF fixture.
testStdout("crlf fixture, all sections", expected("all"), "all", CRLF);
testStdout("crlf fixture, func-specs", expected("func-specs"), "func-specs", CRLF);

// 4. --include-filename prefixes "## <path>" and a blank line.
const withFilename = Buffer.concat([Buffer.from(`## ${SAMPLE}\n\n`), expected("defs")]);
testStdout("--include-filename heading", withFilename, "--include-filename", "defs", SAMPLE);

// 5. --output writes exactly what stdout would carry, in both spellings.
const testMatchesStdout = (description, file) =>
  test(description, () => assertBytes(fs.readFileSync(file), run("all", SAMPLE).stdout));

const viaOutput = path.join(tmp, "via-output");
testExit("--output <path> exits 0", 0, "--output", viaOutput, "all", SAMPLE);
testMatchesStdout("--output <path> matches stdout byte for byte", viaOutput);
const viaOutputEq = path.join(tmp, "via-output-eq");
testExit("--output=<path> exits 0", 0, `--output=${viaOutputEq}`, "all", SAMPLE);
testMatchesStdout("--output=<path> matches stdout byte for byte", viaOutputEq);
const viaNested = path.join(tmp, "no", "such", "dir", "x");
testExit("--output creates missing parent folders", 0, "--output", viaNested, "all", SAMPLE);
testMatchesStdout("--output into new folders matches stdout byte for byte", viaNested);
testExit(
  "--output to unwritable path exits 1",
  1,
  "--output",
  path.join(viaNested, "y"),
  "defs",
  SAMPLE,
);

// 5b. The written file is UTF-8 with LF endings on every platform. This is the reason
// --output exists: PowerShell's own `>` would hand later steps UTF-16LE with CRLF.
test("--output keeps LF endings", () => {
  assert.equal(fs.readFileSync(viaOutput).includes("\r"), false);
});
const utf8Spec = write(
  path.join(tmp, "utf8.plain"),
  "***definitions***\n\n- :Widžet: is a thing — naïve.\n",
);
const wantUtf8 = Buffer.from("- :Widžet: is a thing — naïve.\n");
test("--output keeps non-ASCII text UTF-8", () => {
  const out = path.join(tmp, "utf8.md");
  assert.equal(run("--output", out, "defs", utf8Spec).status, 0);
  assertBytes(fs.readFileSync(out), wantUtf8);
});
testStdout("stdout keeps non-ASCII text UTF-8", wantUtf8, "defs", utf8Spec);

// 6. Two specs in one call, separated by exactly one blank line.
testStdout(
  "two specs, one blank line between",
  Buffer.concat([expected("defs"), Buffer.from("\n- :Gadget: is another thing.\n")]),
  "defs",
  SAMPLE,
  SECOND,
);

// 7. Unreadable inputs exit 1.
testExit("missing spec exits 1", 1, "defs", MISSING);
testExit("directory argument exits 1", 1, "defs", FIXTURES);
// ... but a readable spec later in the list is still printed.
test("unreadable spec does not suppress the readable one", () => {
  assertBytes(run("defs", MISSING, SAMPLE).stdout, expected("defs"));
});

// 8. Usage errors exit 2.
testExit("unknown section exits 2", 2, "nonsense", SAMPLE);
testExit("no arguments exits 2", 2);
testExit("section without a spec exits 2", 2, "defs");
testExit("--output without a path exits 2", 2, "defs", SAMPLE, "--output");
testExit("--help exits 2", 2, "--help");

// 9. A missing section is a warning, not an error.
const testOnlyWarns = (description, ...args) =>
  test(description, () => {
    const { stdout, stderr } = run(...args);
    assert.equal(stdout.toString(), "");
    assert.notEqual(stderr.toString(), "");
  });

testExit("missing section exits 0", 0, "defs", EMPTY);
testOnlyWarns("missing section warns on stderr, stdout empty", "defs", EMPTY);

// 9b. An indented ***acceptance tests*** block is not a section any more, so a spec in the
// old syntax yields no acceptance tests at all - test-scenarios.mjs is what names the cause.
testExit("nested acceptance tests are not a section", 0, "acc-tests", OLD_SYNTAX);
testOnlyWarns("old-syntax spec warns, no acceptance tests body", "acc-tests", OLD_SYNTAX);

// 9c. Inside a fenced code block a section marker and a `>` line are plain text.
const fencedSpec = write(
  path.join(tmp, "fenced.plain"),
  "***definitions***\n\n- :Note: is shown as:\n\n  ```plain\n" +
    "  ***functional specs***\n  > not a comment\n  ```\n\n" +
    "***functional specs***\n\n# alpha\n",
);
testStdout(
  "a marker inside a fence is plain text",
  "- :Note: is shown as:\n\n  ```plain\n  ***functional specs***\n  > not a comment\n  ```\n",
  "defs",
  fencedSpec,
);
testStdout(
  "the marker after the fence still opens its section",
  "# alpha\n",
  "func-specs",
  fencedSpec,
);

// 9d. A fence still open at the end warns once, and the file is read with no fences.
const unclosed = write(
  path.join(tmp, "unclosed.plain"),
  "***definitions***\n\n~~~\n- :Note: is a thing.\n\n***functional specs***\n\n# alpha\n",
);
test("an unclosed fence warns once and the file is read as before", () => {
  const { status, stdout, stderr } = run("func-specs", unclosed);
  assert.equal(status, 0);
  assert.equal(stdout.toString(), "# alpha\n");
  assert.equal(stderr.toString().match(/never closed/g)?.length, 1);
});

// 10. Flags are accepted after the positional arguments too.
testStdout("flag after positionals", withFilename, "defs", SAMPLE, "--include-filename");
