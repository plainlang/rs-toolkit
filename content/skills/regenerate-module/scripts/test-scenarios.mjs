#!/usr/bin/env node
// Collect the test scenarios of one module from its test plain files.
//
// Usage: test-scenarios.mjs [--output <path>] [--tests-folder <folder>] <module.plain>
//
// The scenarios of a functionality live in a test plain file, never in the spec plain file. A
// test plain file carries the frontmatter keys `module:` and `func_id:` and the two sections
// ***conformance tests*** and ***acceptance tests***, each holding `# <scenario-id>` scenarios.
//
// This script reads the `# <func-id>` headings of the module's ***functional specs***, scans
// the tests folder for every .plain file, binds each one to a functionality by its
// frontmatter, merges the scenarios of all files bound to the same functionality, and prints
// them grouped by func-id in regeneration order. The output is the complete and only list of tests
// the agent implements for the module - it never invents a scenario of its own.
//
// Lines inside a fenced code block are kept as plain text, so a marker, heading or `>` line
// there has no effect. Fences are found the same way as in plain-sections.mjs.
//
// --tests-folder <folder> (or --tests-folder=<folder>) names the folder to scan: the one the
// `tests-folder` key of the project's config.yaml names. The folder is shared by every module
// of the project, so a base module's test plain files are found regardless of where its spec
// lives. A named folder that does not exist is a warning. Without the option the script scans
// `tests` next to the module.
//
// A functionality with no test plain file, or one whose file holds no scenario, is a warning:
// the module is still regenerated, that functionality just gets no conformance tests. A test plain file
// whose `func_id:` names no functionality is an error instead, because its scenarios were written
// and the regeneration would throw them away - a renamed or deleted functionality, or a typo.
//
// --output <path> (or --output=<path>) writes the result to <path> instead of stdout, creating
// missing parent folders, for the same reason plain-sections.mjs has it: a Windows PowerShell
// redirect would hand later steps UTF-16LE. Warnings and errors stay on stderr.
//
// Portability: zero dependencies, Node >= 18, no shell - the same command line works from sh,
// PowerShell and cmd alike. Text is held as byte strings, as plain-sections.mjs explains.
//
// Exit: 0 ok (missing or empty test plain files only warn), 1 a spec in the syntax the
//       rs-toolkit regeneration engine no longer supports, a malformed func-id, a test plain
//       file bound to no functionality, an unreadable file or an unwritable --output path,
//       2 usage error.

import fs from "node:fs";
import path from "node:path";
import {
  PROG,
  error,
  extract,
  fenced,
  isDirectory,
  isFrontmatterMarker,
  isReadable,
  markerName,
  openOutput,
  readLines,
  toBytes,
  warning,
  writeText,
} from "./plain-sections.mjs";

const USAGE = `usage: ${PROG} [--output <path>] [--tests-folder <folder>] <module.plain>\n`;

// A func-id or a scenario-id: lowercase letters, digits and hyphens.
const ID_RE = /^[a-z0-9-]+$/;
// The `s` flag matters: a line may hold a lone \r, which `.` does not match without it.
const HEADING_RE = /^#[ \t]+(.*?)[ \t]*$/s;
const FRONT_KEY_RE = /^([A-Za-z_][A-Za-z0-9_]*)[ \t]*:[ \t]*(.*?)[ \t]*$/s;

// Scanned, next to the module, when no --tests-folder is given.
const TESTS_FOLDER = "tests";
const CONFORMANCE = "***conformance tests***";
const ACCEPTANCE = "***acceptance tests***";

/** `file` relative to `start`, with forward slashes, so it reads the same on Windows. */
function show(file, start) {
  return toBytes(path.relative(start, file).split(path.sep).join("/"));
}

/** The `key: value` pairs of the YAML frontmatter; empty when the file has none. */
function frontmatter(file) {
  const [first, ...rest] = readLines(file);
  const pairs = new Map();
  if (first === undefined || !isFrontmatterMarker(first)) return pairs;
  for (const line of rest) {
    if (isFrontmatterMarker(line)) return pairs;
    const match = FRONT_KEY_RE.exec(line);
    if (match !== null) pairs.set(match[1], match[2].replace(/^['"]+|['"]+$/g, ""));
  }
  return new Map(); // no closing marker: the file has no usable frontmatter
}

/**
 * Per line, whether it is outside every fenced code block of a section body.
 *
 * A body whose fence never closes is read with no fences.
 */
function outsideFences(lines) {
  const inside = fenced(lines);
  return lines.map((_, index) => inside === null || !inside[index]);
}

/** [{ id, body: [lines] }] in file order, from a section body or null. */
function scenarios(section, where) {
  const found = [];
  if (section === null) return found;
  const lines = section.split("\n");
  const outside = outsideFences(lines);
  for (const [index, line] of lines.entries()) {
    const match = outside[index] ? HEADING_RE.exec(line) : null;
    if (match !== null) {
      found.push({ id: match[1], body: [] });
    } else if (found.length > 0) {
      found[found.length - 1].body.push(line);
    } else if (line !== "") {
      warning(`${where}: text before the first \`# <scenario-id>\` heading is ignored`);
    }
  }
  // Drop the blank lines that separated the scenarios.
  for (const { body } of found) {
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
  }
  return found;
}

/** The func-ids of the module's ***functional specs***, in regeneration order. */
function funcIds(spec) {
  const shown = toBytes(spec);
  const body = extract(spec, "functional specs", false);
  if (body === null) {
    warning(`no functional specs in ${shown}`);
    return [];
  }

  const lines = body.split("\n");
  const outside = outsideFences(lines);
  if (lines.some((line, index) => outside[index] && markerName(line) === "acceptance tests")) {
    error(
      `${shown} holds a nested ***acceptance tests*** block. The rs-toolkit ` +
        "regeneration engine supports the current syntax only: every " +
        "functionality is a `# <func-id>` heading and its scenarios " +
        "live in a test plain file under the tests folder.",
    );
    return null;
  }

  const found = [];
  for (const [index, line] of lines.entries()) {
    const match = outside[index] ? HEADING_RE.exec(line) : null;
    if (match === null) continue;
    const id = match[1];
    if (!ID_RE.test(id)) {
      error(`${shown}: \`# ${id}\` is not a func-id (lowercase letters, digits and hyphens)`);
      return null;
    }
    if (found.includes(id)) {
      error(`${shown}: the func-id \`${id}\` is used twice`);
      return null;
    }
    found.push(id);
  }

  if (found.length === 0) {
    error(
      `${shown} has no \`# <func-id>\` heading in ***functional specs***. The rs-toolkit ` +
        "regeneration engine supports the current syntax only: every " +
        "functionality is a `# <func-id>` heading and its " +
        "scenarios live in a test plain file under the tests folder.",
    );
    return null;
  }
  return found;
}

/**
 * Every .plain file under `folder`, sorted, so the merge order is the same everywhere.
 *
 * The files of a folder come before those of its subfolders. A linked folder is not entered
 * and a folder that cannot be listed counts as empty.
 */
function testPlainFiles(folder) {
  let names;
  try {
    names = fs.readdirSync(folder);
  } catch {
    return [];
  }
  names.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));

  const files = [];
  const nested = [];
  for (const name of names) {
    const file = path.join(folder, name);
    if (isDirectory(file)) {
      if (!fs.lstatSync(file).isSymbolicLink()) nested.push(...testPlainFiles(file));
    } else if (name.endsWith(".plain")) {
      files.push(file);
    }
  }
  return [...files, ...nested];
}

/** Map of func-id to [{ where, conformance, acceptance }], or null when a file is bound to nothing. */
function bind(spec, module, ids, named) {
  const start = path.dirname(path.resolve(spec));
  const bound = new Map(ids.map((id) => [id, []]));
  const folder = named === null ? path.join(start, TESTS_FOLDER) : path.resolve(named);
  if (!isDirectory(folder)) {
    if (named !== null) {
      warning(`the tests folder ${toBytes(named.split(path.sep).join("/"))} does not exist`);
    }
    return bound;
  }

  let stale = false;
  for (const file of testPlainFiles(folder)) {
    const where = show(file, start);
    const front = frontmatter(file);
    if (!front.has("module") || !front.has("func_id")) {
      warning(`${where} has no \`module:\` and \`func_id:\` frontmatter; skipped`);
      continue;
    }
    if (front.get("module") !== module) continue; // a test plain file of another module
    const funcId = front.get("func_id");
    if (!bound.has(funcId)) {
      // Its scenarios were written for something: a renamed or deleted functionality, or
      // a typo. Regenerating on would throw them away without anyone noticing.
      error(
        `${where} names \`${funcId}\`, which is not a functionality of ${module}. Point ` +
          "`func_id:` at the functionality the scenarios belong to, or delete the file.",
      );
      stale = true;
      continue;
    }
    bound.get(funcId).push({
      where,
      conformance: scenarios(extract(file, "conformance tests", false), where),
      acceptance: scenarios(extract(file, "acceptance tests", false), where),
    });
  }
  return stale ? null : bound;
}

/** The output block of one functionality. */
function merge(module, funcId, files) {
  const out = [`## ${funcId}`, ""];
  if (files.length === 0) {
    warning(
      `${module}:${funcId} has no test plain file; it is regenerated without conformance tests`,
    );
    out.push("> no test plain file");
    return out;
  }

  out.push(`> from ${files.map(({ where }) => where).join(", ")}`);

  const merged = new Map([
    [CONFORMANCE, []],
    [ACCEPTANCE, []],
  ]);
  const seen = new Map();
  for (const { where, conformance, acceptance } of files) {
    for (const [marker, found] of [
      [CONFORMANCE, conformance],
      [ACCEPTANCE, acceptance],
    ]) {
      for (const scenario of found) {
        const { id } = scenario;
        if (!ID_RE.test(id)) {
          warning(
            `${where}: \`# ${id}\` is not a scenario-id (lowercase letters, digits and hyphens)`,
          );
        }
        if (seen.has(id)) {
          warning(
            `${module}:${funcId} has the scenario-id \`${id}\` twice, in ${seen.get(id)} and ` +
              `${where}; the second one is skipped`,
          );
          continue;
        }
        seen.set(id, where);
        merged.get(marker).push(scenario);
      }
    }
  }

  if (seen.size === 0) {
    warning(
      `${module}:${funcId} has no test scenario; it is regenerated without conformance tests`,
    );
    out.push("> no test scenarios");
    return out;
  }

  for (const [marker, found] of merged) {
    if (found.length === 0) continue;
    out.push("", marker);
    for (const { id, body } of found) out.push("", `# ${id}`, ...body);
  }
  return out;
}

function report(module, ids, bound) {
  const out = [
    `# Test scenarios of ${module}`,
    "",
    "> The complete list of tests to implement for this module. The agent",
    "> implements these scenarios and no others; it never invents one.",
  ];
  for (const id of ids) out.push("", ...merge(module, id, bound.get(id)));
  return `${out.join("\n")}\n`;
}

/** Null when the usage text is due. */
function parseArgs(argv) {
  let out = null;
  let folder = null;
  const positional = [];
  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === "--output") {
      if (args.length === 0) {
        error("--output requires a path");
        return null;
      }
      out = args.shift();
    } else if (arg.startsWith("--output=")) {
      out = arg.slice("--output=".length);
      if (out === "") {
        error("--output requires a path");
        return null;
      }
    } else if (arg === "--tests-folder" || arg.startsWith("--tests-folder=")) {
      if (folder !== null) {
        error("--tests-folder takes one folder and is given once");
        return null;
      }
      if (arg.includes("=")) folder = arg.slice("--tests-folder=".length);
      else if (args.length > 0 && !args[0].startsWith("-")) folder = args.shift();
      else folder = ""; // nothing follows, or another option does: use the = form for such a name
      if (folder === "") {
        error("--tests-folder requires a folder");
        return null;
      }
    } else if (arg === "-h" || arg === "--help") {
      return null;
    } else {
      positional.push(arg);
    }
  }
  return { out, folder, positional };
}

function main(argv) {
  const options = parseArgs(argv);
  if (options === null || options.positional.length !== 1) {
    writeText(2, USAGE);
    return 2;
  }
  const { out, folder, positional } = options;
  const [spec] = positional;

  let ids;
  try {
    if (!isReadable(spec)) throw new Error("not a readable file");
    ids = funcIds(spec);
  } catch {
    error(`cannot read ${toBytes(spec)}`);
    return 1;
  }
  if (ids === null) return 1;

  const module = toBytes(path.basename(spec).replace(/\.plain$/, ""));

  let bound;
  try {
    bound = bind(spec, module, ids, folder);
  } catch {
    error(`cannot read the test plain files of ${module}`);
    return 1;
  }
  if (bound === null) return 1;

  const text = report(module, ids, bound);

  if (out === null) {
    writeText(1, text);
    return 0;
  }
  const sink = openOutput(out);
  if (sink === null) return 1;
  try {
    writeText(sink, text);
  } finally {
    fs.closeSync(sink);
  }
  return 0;
}

// Set the exit code instead of calling process.exit(), so nothing written is ever cut off.
process.exitCode = main(process.argv.slice(2));
