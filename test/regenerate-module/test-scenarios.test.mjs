// Tests for content/skills/regenerate-module/scripts/test-scenarios.mjs. The cases run in order.
//
// Most cases build a throwaway module in a temporary folder, because what is under test is
// how the script pairs a module spec with the test plain files next to it - a shape that a
// fixed fixture tree can only show once.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { FIXTURES, assertBytes, expected, harness, scriptPath, tempDir, write } from "./helpers.mjs";

const { run, testStdout, testExit } = harness("test-scenarios.mjs");
const tmp = tempDir();

const SAMPLE = path.join(FIXTURES, "sample.plain");
const OLD_SYNTAX = path.join(FIXTURES, "old-syntax.plain");
const EMPTY = path.join(FIXTURES, "no-sections.plain");

const SPEC = `---
description: A module built for one assertion.
---

***functional specs***

# alpha
The first functionality.

# beta
The second functionality.
`;

/** A fresh folder holding `name`.plain, returned as the path of that spec. */
const makeModule = (name, spec = SPEC) => write(path.join(tmp, name, `${name}.plain`), spec);

/** A test plain file for `funcId` under the spec's tests/ folder, at the conventional path. */
function testPlain(spec, funcId, body, options = {}) {
  const { module = path.basename(spec, ".plain"), name = funcId, newline = "\n" } = options;
  const text = `---\nmodule: ${module}\nfunc_id: ${funcId}\n---\n\n${body}`;
  return write(
    path.join(path.dirname(spec), "tests", module, `${name}.plain`),
    text.replaceAll("\n", newline),
  );
}

/** Run the script and return the streams as text. */
function runText(...args) {
  const { status, stdout, stderr } = run(...args);
  return { status, out: stdout.toString(), err: stderr.toString() };
}

const count = (text, part) => text.split(part).length - 1;

const assertIncludes = (text, ...parts) => {
  for (const part of parts) assert.ok(text.includes(part), `missing ${part} in:\n${text}`);
};

const assertExcludes = (text, ...parts) => {
  for (const part of parts) assert.ok(!text.includes(part), `unexpected ${part} in:\n${text}`);
};

// 1. The fixture tree end to end: one bound file, one empty file, one functionality with
// no file at all - and the warnings that name the last two.
testStdout("fixture module, grouped by func-id", expected("scenarios"), SAMPLE);
for (const want of [
  "sample:list-widgets has no test scenario",
  "sample:delete-widget has no test plain file",
]) {
  test(`warns: ${want}`, () => assertIncludes(runText(SAMPLE).err, want));
}
testExit("a missing or empty test plain file still exits 0", 0, SAMPLE);

// 2. Scenario bodies are copied verbatim, whatever shape they have.
const shapes = makeModule("shapes");
testPlain(
  shapes,
  "alpha",
  `***conformance tests***

> this comment is dropped

# prose-scenario
One sentence that says what happens.

# bullet-scenario
given:
  - :App: is running
then:
  - it answers

***acceptance tests***

# rejects-nothing
Nothing is rejected.
`,
);
testPlain(shapes, "beta", "***conformance tests***\n***acceptance tests***\n");
testStdout(
  "scenario bodies are copied verbatim",
  `# Test scenarios of shapes

> The complete list of tests to implement for this module. The agent
> implements these scenarios and no others; it never invents one.

## alpha

> from tests/shapes/alpha.plain

***conformance tests***

# prose-scenario
One sentence that says what happens.

# bullet-scenario
given:
  - :App: is running
then:
  - it answers

***acceptance tests***

# rejects-nothing
Nothing is rejected.

## beta

> from tests/shapes/beta.plain
> no test scenarios
`,
  shapes,
);

// 3. CRLF test plain files yield byte-identical output.
const oneScenario = `***conformance tests***

# one-scenario
It happens.

***acceptance tests***
`;
const crlf = makeModule("crlf");
testPlain(crlf, "alpha", oneScenario, { newline: "\r\n" });
const lf = makeModule("lf");
testPlain(lf, "alpha", oneScenario);
test("crlf test plain file matches the lf one", () => {
  assert.equal(runText(crlf).out.replaceAll("crlf", "lf"), runText(lf).out);
});

// 4. Two files bound to one functionality merge; a repeated scenario-id is skipped.
const merged = makeModule("merged");
testPlain(
  merged,
  "alpha",
  `***conformance tests***

# first
From the first file.

***acceptance tests***
`,
  { name: "a-first" },
);
testPlain(
  merged,
  "alpha",
  `***conformance tests***

# second
From the second file.

# first
A repeat of a scenario-id already taken.

***acceptance tests***
`,
  { name: "b-second" },
);
test("two files bound to one functionality merge", () => {
  const { out } = runText(merged);
  assertIncludes(out, "# first\nFrom the first file.", "# second\nFrom the second file.");
});
test("a repeated scenario-id is skipped and warned about", () => {
  const { out, err } = runText(merged);
  assertExcludes(out, "A repeat of a scenario-id");
  assertIncludes(err, "scenario-id `first` twice");
});

// 5. Files that do not belong to this module, or to no functionality of it.
const strays = makeModule("strays");
testPlain(
  strays,
  "alpha",
  `***conformance tests***

# bound
It is bound.

***acceptance tests***
`,
);
testPlain(
  strays,
  "alpha",
  `***conformance tests***

# other-module
It belongs to another module.

***acceptance tests***
`,
  { module: "elsewhere" },
);
write(path.join(path.dirname(strays), "tests", "notes.plain"), "no frontmatter here\n");
test("another module's test plain file is left out", () => {
  assertExcludes(runText(strays).out, "other-module");
});
test("another module's test plain file is passed over in silence", () => {
  assertExcludes(runText(strays).err, "elsewhere");
});
test("a .plain file with no frontmatter warns and is skipped", () => {
  assertIncludes(runText(strays).err, "has no `module:` and `func_id:`");
});
testExit("a file of another module still exits 0", 0, strays);

// 5b. A test plain file bound to no functionality stops the run: its scenarios were written
// for something - a renamed or deleted functionality, or a typo - and would be thrown away.
const stale = makeModule("stale");
testPlain(
  stale,
  "gamma",
  `***conformance tests***

# orphan
It names a functionality that is gone.

***acceptance tests***
`,
);
testExit("a test plain file bound to no functionality exits 1", 1, stale);
test("the stale file and its func-id are named in the error", () => {
  const { err } = runText(stale);
  assertIncludes(err, "is not a functionality of stale", "tests/stale/gamma.plain");
});

// 6. The syntax the rs-toolkit regeneration engine no longer supports: a nested block, or
// bullets with no func-id.
testExit("a nested acceptance tests block exits 1", 1, OLD_SYNTAX);
test("the nested block is named in the error", () => {
  assertIncludes(runText(OLD_SYNTAX).err, "nested ***acceptance tests***");
});
const bullets = makeModule(
  "bullets",
  `---
description: Functional specs as bullets, the shape the rs-toolkit regeneration engine no longer supports.
---

***functional specs***

- Create a :Widget: from a name.
`,
);
testExit("functional specs without a func-id heading exit 1", 1, bullets);
test("the missing heading is named in the error", () => {
  assertIncludes(runText(bullets).err, "no `# <func-id>` heading");
});

// 7. Malformed ids. A func-id names files and regeneration steps, so it stops the run; a
// scenario-id only labels a test, so it warns and the scenario is still regenerated.
const shouty = makeModule("shouty", SPEC.replace("# alpha", "# Alpha Spec"));
testExit("a func-id that is not lowercase-hyphen exits 1", 1, shouty);
const loud = makeModule("loud");
testPlain(
  loud,
  "alpha",
  `***conformance tests***

# Shouty Scenario
It is still regenerated.

***acceptance tests***
`,
);
test("a malformed scenario-id warns and the scenario is kept", () => {
  const { out, err } = runText(loud);
  assertIncludes(err, "is not a scenario-id");
  assertIncludes(out, "# Shouty Scenario");
});

// 7b. Inside a fenced code block a heading or a section marker is plain text, in the
// functional specs and in a test plain file alike.
const fences = makeModule(
  "fences",
  SPEC.replace(
    "The first functionality.",
    "The first functionality. It prints:\n\n```\n# not-a-func-id\n```",
  ),
);
testPlain(
  fences,
  "alpha",
  `***conformance tests***

# prints-a-block
The output is:

\`\`\`\`text
# not-a-scenario
***acceptance tests***
\`\`\`\`

***acceptance tests***

# rejects-nothing
Nothing is rejected.
`,
);
test("a heading or a marker inside a fence is plain text", () => {
  const { status, out, err } = runText(fences);
  assert.equal(status, 0, err);
  assertIncludes(out, "\n# not-a-scenario\n***acceptance tests***\n````\n", "\n# rejects-nothing\n");
  assertExcludes(out, "## not-a-func-id");
  assertExcludes(err, "before the first");
});

// 7c. A fence still open at the end warns once, and the file is read with no fences.
const openFence = makeModule("open-fence");
testPlain(
  openFence,
  "alpha",
  `***conformance tests***

# shows-a-block
\`\`\`
# second-scenario
Still read as a scenario.

***acceptance tests***
`,
);
test("an unclosed fence warns once and the file is read as before", () => {
  const { status, out, err } = runText(openFence);
  assert.equal(status, 0, err);
  assertIncludes(out, "\n# second-scenario\n");
  assert.equal(count(err, "never closed"), 1);
});

// 7d. A missing closer is read like an unclosed fence when a later fence of the same kind
// opens with an info string: one warning, and the file is read with no fences.
const missingCloser = makeModule("missing-closer");
testPlain(
  missingCloser,
  "alpha",
  `***conformance tests***

# prints-json
The output is:

\`\`\`json
{"a": 1}

# prints-other
Some text.

***acceptance tests***

# rejects-bad
Input:

\`\`\`json
{"bad": true}
\`\`\`
`,
);
test("a missing closer before a later fence warns and the test file is read as before", () => {
  const { status, out, err } = runText(missingCloser);
  assert.equal(status, 0, err);
  assertIncludes(out, "\n# prints-other\n", "\n***acceptance tests***\n\n# rejects-bad\n");
  assert.equal(count(err, "never closed"), 1);
});
const missingSpec = makeModule(
  "missing-spec",
  `---
description: A closer is missing in the first functionality.
---

***functional specs***

# alpha
Prints:

\`\`\`text
hello

# beta
Prints:

\`\`\`text
bye
\`\`\`
`,
);
test("a missing closer before a later fence warns and the spec is read as before", () => {
  const { status, out, err } = runText(missingSpec);
  assert.equal(status, 0, err);
  assertIncludes(out, "\n## beta\n");
  assert.equal(count(err, "never closed"), 1);
});

// 7e. A fence indented with a tab, as in a list item, closes on a tab-indented line too.
const tabbed = makeModule(
  "tabbed",
  SPEC.replace("The first functionality.", "- Prints:\n\t```\n\t# not-a-func-id\n\t```"),
);
test("a tab-indented fence closes on a tab-indented line", () => {
  const { status, out, err } = runText(tabbed);
  assert.equal(status, 0, err);
  assertExcludes(out, "## not-a-func-id");
  assertExcludes(err, "never closed");
});

// 8. A module with no functional specs at all is a warning, not a failure.
testExit("a spec with no functional specs exits 0", 0, EMPTY);
test("the empty spec warns on stderr", () => {
  assertIncludes(runText(EMPTY).err, "no functional specs");
});

// 9. --output writes exactly what stdout would carry, UTF-8 with LF, parents created.
const viaOutput = path.join(tmp, "out", "scenarios.md");
testExit("--output creates missing parent folders", 0, "--output", viaOutput, SAMPLE);
test("--output matches stdout byte for byte", () => {
  assertBytes(fs.readFileSync(viaOutput), run(SAMPLE).stdout);
});
test("--output keeps LF endings", () => {
  assert.equal(fs.readFileSync(viaOutput).includes("\r"), false);
});
const utf8 = makeModule("utf8");
testPlain(
  utf8,
  "alpha",
  `***conformance tests***

# naive-widget
A :Widget: named "Widžet" is created - naïve.

***acceptance tests***
`,
);
const utf8Out = path.join(tmp, "utf8.md");
testExit("--output=<path> exits 0", 0, `--output=${utf8Out}`, utf8);
test("--output keeps non-ASCII text UTF-8", () => {
  assert.ok(fs.readFileSync(utf8Out).includes(Buffer.from("Widžet")));
});
testExit(
  "--output to unwritable path exits 1",
  1,
  "--output",
  path.join(viaOutput, "y"),
  SAMPLE,
);

// 9b. --tests-folder: the folder config.yaml names is scanned instead of the tests/ next
// to the module, so a base module finds its test plain files wherever its spec lives.
const base = makeModule("library");
const shared = path.join(tmp, "app", "tests");
const beside = path.join(path.dirname(base), "tests");
const sharedBody = (funcId, scenarioId) => `---
module: library
func_id: ${funcId}
---

***conformance tests***

# ${scenarioId}
It happens.

***acceptance tests***
`;
write(path.join(shared, "library", "alpha.plain"), sharedBody("alpha", "from-shared"));
test("without --tests-folder only tests/ next to the module is scanned", () => {
  const { status, out, err } = runText(base);
  assert.equal(status, 0, err);
  assertExcludes(out, "from-shared");
  assertIncludes(err, "library:alpha has no test plain file");
});
test("--tests-folder binds a test plain file kept away from the module", () => {
  const { status, out, err } = runText("--tests-folder", shared, base);
  assert.equal(status, 0, err);
  assertIncludes(out, "# from-shared", "> from ../app/tests/library/alpha.plain");
  assertExcludes(err, "library:alpha has no test plain file");
});
test("--tests-folder replaces the tests/ next to the module", () => {
  write(path.join(beside, "library", "beta.plain"), sharedBody("beta", "from-beside"));
  assertExcludes(runText(`--tests-folder=${shared}`, base).out, "from-beside");
});
testExit(
  "a repeated --tests-folder exits 2",
  2,
  "--tests-folder",
  shared,
  `--tests-folder=${beside}`,
  base,
);
test("a missing --tests-folder warns and exits 0", () => {
  const { status, out, err } = runText("--tests-folder", path.join(tmp, "nowhere"), base);
  assert.equal(status, 0, err);
  assertIncludes(err, "nowhere does not exist");
  assertIncludes(out, "## alpha");
});
testExit("--tests-folder without a folder exits 2", 2, base, "--tests-folder");
testExit("--tests-folder= without a folder exits 2", 2, "--tests-folder=", base);
test("--tests-folder followed by another option exits 2", () => {
  const never = path.join(tmp, "never.md");
  const { status, err } = runText("--tests-folder", `--output=${never}`, base);
  assert.equal(status, 2);
  assertIncludes(err, "--tests-folder requires a folder");
});
testExit(
  "--tests-folder followed by itself exits 2",
  2,
  "--tests-folder",
  "--tests-folder",
  shared,
  base,
);
test("--tests-folder=<folder> takes a folder name that starts with a hyphen", () => {
  write(path.join(tmp, "-dashed", "alpha.plain"), sharedBody("alpha", "from-dashed"));
  const script = scriptPath("test-scenarios.mjs");
  const { stdout } = spawnSync(process.execPath, [script, "--tests-folder=-dashed", base], {
    cwd: tmp,
  });
  assertIncludes(stdout.toString(), "# from-dashed");
});

// 10. Unreadable inputs exit 1, usage errors exit 2.
testExit("missing spec exits 1", 1, path.join(FIXTURES, "does-not-exist.plain"));
testExit("directory argument exits 1", 1, FIXTURES);
testExit("no arguments exits 2", 2);
testExit("two specs exit 2", 2, SAMPLE, EMPTY);
testExit("--output without a path exits 2", 2, SAMPLE, "--output");
testExit("--help exits 2", 2, "--help");

// 11. test-scenarios.mjs imports plain-sections.mjs, which must stay a silent library then. Run
// as a script with these arguments it would print a section instead.
test("importing plain-sections.mjs does not run its main", () => {
  const url = pathToFileURL(scriptPath("plain-sections.mjs")).href;
  const importer = write(path.join(tmp, "importer.mjs"), `import ${JSON.stringify(url)};\n`);
  const { status, stdout, stderr } = spawnSync(process.execPath, [importer, "defs", SAMPLE]);
  assert.equal(status, 0, stderr.toString());
  assert.equal(stdout.toString(), "");
  assert.equal(stderr.toString(), "");
  // The real importer, given what is a usage error to it, prints its own usage text only.
  const own = runText("defs", SAMPLE);
  assert.equal(own.status, 2);
  assert.equal(own.out, "");
  assert.equal(
    own.err,
    "usage: test-scenarios.mjs [--output <path>] [--tests-folder <folder>] <module.plain>\n",
  );
});
