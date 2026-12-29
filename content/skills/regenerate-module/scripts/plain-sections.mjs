#!/usr/bin/env node
// Extract one section from .plain specs and print the bodies to stdout.
//
// Usage: plain-sections.mjs [--include-filename] [--output <path>] <section> <spec.plain> [spec.plain ...]
//
// Sections (case-insensitive, `-` and `_` interchangeable):
//   definitions          defs        :plainDefinitions:
//   implementation-reqs  impl-reqs   impl    :plainImplementationReqs:
//   test-reqs                                :plainTestReqs:
//   functional-specs     func-specs  specs   :plainFunctionality:
//   conformance-tests    conf-tests          :ConformanceTests:
//   acceptance-tests     acc-tests           :AcceptanceTests:
//   all                  all-sections everything   - every section, in file order
//
// The first four sections live in a spec plain file and the two test sections in a test plain
// file; `all` prints whichever of them the given file holds. Every section is top level - a
// marker that is indented is not a section.
//
// The ***section*** marker itself is never printed, except for `all`, which keeps every
// section's own marker so the sections stay distinguishable. `>` comment lines are always
// dropped. With --include-filename each body is preceded by a "## <path>" heading.
//
// Lines inside a fenced code block are kept as plain text, so a marker, heading or `>` line
// there has no effect. A fence opens on a line that starts with three or more backticks or
// tildes. It closes on the next line holding only at least as many of the same character. A
// fence still open at the end of a file is a warning, and that file is read with no fences.
// So is a fence that opens again with an info string, such as ```json, before it closes.
//
// --output <path> (or --output=<path>) writes the result to <path> instead of stdout, creating
// missing parent folders, so callers never need shell redirection. Windows PowerShell 5.1
// writes UTF-16LE for `>` and `>>`, which corrupts files that later steps read back, so
// redirecting here rather than in the calling shell keeps the output UTF-8/LF on every
// platform. Warnings stay on stderr.
//
// Portability: zero dependencies, Node >= 18, no shell and no awk - so the same command line
// works from sh, PowerShell and cmd alike.
//
// Text is held as byte strings: one character per byte (latin1), never decoded. Every byte of
// a spec, valid UTF-8 or not, therefore comes out exactly as it went in. Paths and arguments
// are ordinary strings and go through toBytes() before they are printed or compared to text.
//
// Exit: 0 ok (a missing section only warns on stderr), 1 unreadable file or unwritable
//       --output path, 2 usage error / unknown section.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

// The invoked script, which is test-scenarios.mjs when that one imports this module.
export const PROG = path.basename(process.argv[1] ?? SELF);

const USAGE = `usage: ${PROG} [--include-filename] [--output <path>] <section> <spec.plain> [spec.plain ...]

sections (case-insensitive, - and _ interchangeable):
  definitions          defs       :plainDefinitions:
  implementation-reqs  impl-reqs  impl    :plainImplementationReqs:
  test-reqs                               :plainTestReqs:
  functional-specs     func-specs specs   :plainFunctionality:
  conformance-tests    conf-tests         :ConformanceTests:
  acceptance-tests     acc-tests          :AcceptanceTests:
  all                  all-sections everything
`;

// Every alias, normalized, mapped to the canonical section name the parser matches on.
const SECTIONS = new Map([
  ["definitions", "definitions"],
  ["defs", "definitions"],
  ["plaindefinitions", "definitions"],
  ["implementation reqs", "implementation reqs"],
  ["impl reqs", "implementation reqs"],
  ["impl", "implementation reqs"],
  ["plainimplementationreqs", "implementation reqs"],
  ["test reqs", "test reqs"],
  ["plaintestreqs", "test reqs"],
  ["functional specs", "functional specs"],
  ["func specs", "functional specs"],
  ["specs", "functional specs"],
  ["plainfunctionality", "functional specs"],
  ["conformance tests", "conformance tests"],
  ["conf tests", "conformance tests"],
  ["conformancetests", "conformance tests"],
  ["acceptance tests", "acceptance tests"],
  ["acc tests", "acceptance tests"],
  ["acceptancetests", "acceptance tests"],
  ["all", "all"],
  ["all sections", "all"],
  ["everything", "all"],
]);

// Unicode whitespace, spelled out because \s also matches a byte order mark and misses some
// control characters.
const SPACE = "[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const SPACES_RE = new RegExp(`${SPACE}+`, "g");
const FRONTMATTER_RE = new RegExp(`^${SPACE}*---${SPACE}*$`);

const COMMENT_RE = /^[ \t]*>/;
const BLANK_RE = /^[ \t]*$/;
// The `s` flag matters: a line may hold a lone \r, which `.` does not match without it.
const MARKER_RE = /^[ \t]*\*\*\*(.*)\*\*\*[ \t]*$/s;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})/;

// Files whose unclosed fence was already warned about, so each is named once per run.
const unclosedWarned = new Set();

/** An ordinary string, such as a path or an argument, as a byte string. */
export function toBytes(text) {
  return Buffer.from(text, "utf8").toString("latin1");
}

/** Write a byte string to a file descriptor, completely, before returning. */
export function writeText(fd, bytes) {
  const buffer = Buffer.from(bytes, "latin1");
  let offset = 0;
  while (offset < buffer.length) {
    try {
      offset += fs.writeSync(fd, buffer, offset);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      // A non-blocking pipe whose reader is behind: wait a moment and go on.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}

/** Print an error; `message` is a byte string. */
export function error(message) {
  writeText(2, `${PROG}: error: ${message}\n`);
}

/** Print a warning; `message` is a byte string. */
export function warning(message) {
  writeText(2, `${PROG}: warning: ${message}\n`);
}

export function isDirectory(file) {
  try {
    return fs.statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/** Whether `file` is something other than a folder that this process may read. */
export function isReadable(file) {
  if (isDirectory(file)) return false;
  try {
    fs.accessSync(file, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/** Create or truncate `file`, with its parent folders; null, after an error, when that fails. */
export function openOutput(file) {
  try {
    // The extra character keeps a trailing slash meaning "inside this folder".
    const parent = path.dirname(`${file}x`);
    if (!isDirectory(parent)) fs.mkdirSync(parent, { recursive: true });
    return fs.openSync(file, "w");
  } catch {
    error(`cannot write ${toBytes(file)}`);
    return null;
  }
}

/** Lowercase, - / _ -> space, collapse and trim whitespace, strip the colons of :Concept:. */
function normalizeSection(name) {
  return name
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(SPACES_RE, " ")
    .replace(/^ | $/g, "")
    .replace(/^:/, "")
    .replace(/:$/, "");
}

/** Section name of a ***marker*** line, normalized; null if the line is not a marker. */
export function markerName(line) {
  const match = MARKER_RE.exec(line);
  if (match === null) return null;
  const name = match[1]
    .toLowerCase()
    .replace(/[ \t]+/g, " ")
    .replace(/^ | $/g, "");
  return name === "" ? null : name; // a bare ****** is not a section marker
}

/** The lines of a file as byte strings: split on \n only, one trailing \r stripped. */
export function readLines(file) {
  let text = fs.readFileSync(file, "latin1");
  if (text === "") return [];
  if (text.endsWith("\n")) text = text.slice(0, -1);
  return text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

/** Whether a line is the `---` that opens and closes the YAML frontmatter. */
export function isFrontmatterMarker(line) {
  return FRONTMATTER_RE.test(Buffer.from(line, "latin1").toString("utf8"));
}

/** Index of the first line after the YAML frontmatter; 0 when the file has none. */
function frontmatterEnd(lines) {
  if (lines.length === 0 || !isFrontmatterMarker(lines[0])) return 0;
  for (let index = 1; index < lines.length; index++) {
    if (isFrontmatterMarker(lines[index])) return index + 1;
  }
  return 0;
}

/**
 * Per line, whether it is inside a fenced code block, the fence lines included.
 *
 * Null when a fence is still open at the end of `lines`, or opens again before it closes.
 */
export function fenced(lines, start = 0) {
  const inside = new Array(lines.length).fill(false);
  let fence = null;
  for (let index = start; index < lines.length; index++) {
    const line = lines[index];
    const match = FENCE_RE.exec(line);
    if (fence === null) {
      if (match !== null) {
        fence = match[1];
        inside[index] = true;
      }
      continue;
    }
    inside[index] = true;
    if (match === null || match[1][0] !== fence[0] || match[1].length < fence.length) continue;
    // An opener with an info string: the closer before it is missing.
    if (!BLANK_RE.test(line.slice(match[0].length))) return null;
    fence = null;
  }
  return fence === null ? inside : null;
}

/** The body of `want` in `file`, newline-terminated; null when the section is absent. */
export function extract(file, want, showPath) {
  const buf = [];
  let pending = 0; // blank lines held back, so a trailing run never reaches the output
  let inSection = false;

  const lines = readLines(file);
  let inside = fenced(lines, frontmatterEnd(lines));
  if (inside === null) {
    if (!unclosedWarned.has(file)) {
      unclosedWarned.add(file);
      warning(
        `${toBytes(file)}: a code fence is never closed, so the file is read with no fences`,
      );
    }
    inside = new Array(lines.length).fill(false);
  }

  for (const [index, line] of lines.entries()) {
    const inFence = inside[index];
    const marker = inFence ? null : markerName(line);

    if (marker !== null && line.startsWith("***")) {
      if (want === "all") {
        if (buf.length > 0) buf.push(""); // blank line before each new section
        buf.push(line); // keep the ***marker*** verbatim
        inSection = true;
        pending = 0;
      } else if (marker === want) {
        inSection = true;
        pending = 0;
      } else {
        inSection = false;
      }
      continue;
    }
    if (!inSection) continue;
    if (!inFence && COMMENT_RE.test(line)) continue;
    if (BLANK_RE.test(line)) {
      if (buf.length > 0) pending++;
      continue;
    }
    for (; pending > 0; pending--) buf.push("");
    buf.push(line);
  }

  while (buf.length > 0 && BLANK_RE.test(buf[buf.length - 1])) buf.pop();
  if (buf.length === 0) return null;

  const head = showPath ? [`## ${toBytes(file)}`, ""] : [];
  return `${[...head, ...buf].join("\n")}\n`;
}

/**
 * Options are recognized wherever they appear, including after the positionals.
 *
 * Null when the usage text is due.
 */
function parseArgs(argv) {
  let showPath = false;
  let out = null;
  const positional = [];

  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === "--include-filename") {
      showPath = true;
    } else if (arg === "--output") {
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
    } else if (arg === "-h" || arg === "--help") {
      return null;
    } else {
      positional.push(arg);
    }
  }

  return { showPath, out, positional };
}

function main(argv) {
  const options = parseArgs(argv);
  if (options === null || options.positional.length < 2) {
    writeText(2, USAGE);
    return 2;
  }
  const { showPath, out, positional } = options;
  const [sectionArg, ...specs] = positional;

  const want = SECTIONS.get(normalizeSection(sectionArg));
  if (want === undefined) {
    error(`unknown section: ${toBytes(sectionArg)}`);
    writeText(2, USAGE);
    return 2;
  }

  // Open once, here, so every write below lands in the file. Truncating up front makes an
  // unwritable path a clean error before any spec is read.
  const sink = out === null ? 1 : openOutput(out);
  if (sink === null) return 1;

  let exitStatus = 0;
  let printed = false;
  try {
    for (const spec of specs) {
      let body;
      try {
        if (!isReadable(spec)) throw new Error("not a readable file");
        body = extract(spec, want, showPath);
      } catch {
        error(`cannot read ${toBytes(spec)}`);
        exitStatus = 1;
        continue;
      }

      if (body === null) {
        warning(
          want === "all"
            ? `no sections in ${toBytes(spec)}`
            : `no '${want}' in ${toBytes(spec)}`,
        );
        continue;
      }

      if (printed) writeText(sink, "\n");
      writeText(sink, body);
      printed = true;
    }
  } finally {
    if (out !== null) fs.closeSync(sink);
  }

  return exitStatus;
}

function isInvokedDirectly() {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(SELF);
  } catch {
    return false;
  }
}

// Set the exit code instead of calling process.exit(), so nothing written is ever cut off.
if (isInvokedDirectly()) process.exitCode = main(process.argv.slice(2));
