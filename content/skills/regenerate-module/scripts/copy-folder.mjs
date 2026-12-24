#!/usr/bin/env node
// Copy the complete contents of one folder into another, recursively.
//
// Usage: copy-folder.mjs [--mirror] <source> <destination>
//
// The destination folder is created if it does not exist. If it already
// exists, the source contents are merged into it and files with the same
// name are overwritten - the same semantics as `cp -r <source>/* <dest>/`
// on unix, but working identically on macOS, Linux and Windows. Links in the
// source are followed. File modes are kept, modification times are not.
//
// --mirror makes the destination an exact copy: whatever it holds and the
// source does not is deleted first, so nothing from an earlier copy is left
// behind. The source is checked before anything is deleted, and a source and
// destination that are the same folder, or one inside the other, are refused.
//
// Exits 0 on success, 1 on error (source missing or not a directory, a failed
// copy or delete, or overlapping folders with --mirror), 2 on a usage error.
//
// Zero dependencies, Node >= 18. The copy is written out by hand because
// fs.cpSync is experimental before Node 22.3.

import fs from "node:fs";
import path from "node:path";

const PROG = path.basename(process.argv[1]);

const USAGE = `usage: ${PROG} [-h] [--mirror] source destination\n`;

const HELP = `${USAGE}
Copy the complete contents of a folder to a destination folder.

positional arguments:
  source       folder to copy from
  destination  folder to copy into

options:
  -h, --help   show this help message and exit
  --mirror     delete from the destination whatever the source does not hold
`;

/** What `file` is, links followed; undefined when it does not exist or cannot be reached. */
function stat(file) {
  try {
    return fs.statSync(file, { bigint: true });
  } catch {
    return undefined;
  }
}

/** `file` without empty and `.` segments. `..` stays, because the folder before it may be a link. */
function tidy(file) {
  const { root } = path.parse(file);
  const segments = file
    .slice(root.length)
    .split(path.sep === "\\" ? /[\\/]/ : "/")
    .filter((segment) => segment !== "" && segment !== ".");
  return root + segments.join(path.sep) || ".";
}

/** `name` inside `folder`. Unlike path.join, keeps a `..` in `folder`, for the same reason. */
function inside(folder, name) {
  return folder + path.sep + name;
}

/** Whether `child` is `parent` or lies inside it; both are real paths. */
function contains(parent, child) {
  const relative = path.relative(parent, child);
  return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
}

/** Delete what `destination` holds and `source` does not hold as the same kind of entry. */
function prune(source, destination) {
  for (const entry of fs.readdirSync(destination)) {
    const target = inside(destination, entry);
    const twin = stat(inside(source, entry));
    const found = fs.lstatSync(target);
    if (found.isSymbolicLink()) {
      // The copy writes real files and folders, so a link here is never its work, and
      // copying into a linked folder would write outside the destination.
      fs.unlinkSync(target);
    } else if (found.isDirectory()) {
      if (twin?.isDirectory()) prune(inside(source, entry), target);
      else fs.rmSync(target, { recursive: true });
    } else if (!twin?.isFile()) {
      fs.unlinkSync(target);
    }
  }
}

function copyMode(source, target) {
  fs.chmodSync(target, fs.statSync(source).mode & 0o7777);
}

/** Copy one file, into `target` when that is a folder, as `cp` does. */
function copyFile(source, target) {
  if (stat(target)?.isDirectory()) target = inside(target, path.basename(source));
  const from = fs.statSync(source, { bigint: true });
  const to = stat(target);
  if (!from.isFile()) throw new Error(`not a regular file: ${source}`);
  if (to?.isFIFO()) throw new Error(`not a regular file: ${target}`);
  if (to && from.dev === to.dev && from.ino === to.ino) {
    throw new Error(`${source} and ${target} are the same file`);
  }
  fs.copyFileSync(source, target);
  copyMode(source, target);
}

/** Copy the contents of `source` into `destination`; returns what failed, after trying it all. */
function copyTree(source, destination) {
  const failures = [];
  const attempt = (action) => {
    try {
      action();
    } catch (err) {
      failures.push(err.message);
    }
  };

  // List before creating the destination, which may lie inside the source.
  const entries = fs.readdirSync(source);
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of entries) {
    const from = inside(source, entry);
    const to = inside(destination, entry);
    attempt(() => {
      if (stat(from)?.isDirectory()) failures.push(...copyTree(from, to));
      else copyFile(from, to);
    });
  }
  // Last, so that a read-only folder can still be filled.
  attempt(() => copyMode(source, destination));
  return failures;
}

/** { mirror, source, destination }, or the exit code when there is nothing to copy. */
function parseArgs(argv) {
  let mirror = false;
  let optionsEnded = false;
  const positional = [];
  const unknown = [];

  const addPath = (arg) => (positional.length < 2 ? positional : unknown).push(arg);

  for (const arg of argv) {
    if (optionsEnded || !arg.startsWith("-") || arg === "-") {
      addPath(arg);
    } else if (arg === "--") {
      optionsEnded = true;
    } else if (arg === "-h" || (arg.length > 2 && "--help".startsWith(arg))) {
      process.stdout.write(HELP);
      return 0;
    } else if (arg.length > 2 && "--mirror".startsWith(arg)) {
      mirror = true;
    } else if (/ |^-\d*\.?\d+$/.test(arg)) {
      addPath(arg); // never an option: a path such as `-1` or `-my folder`
    } else {
      unknown.push(arg);
    }
  }

  let problem = null;
  if (positional.length < 2) {
    const missing = ["source", "destination"].slice(positional.length).join(", ");
    problem = `the following arguments are required: ${missing}`;
  } else if (unknown.length > 0) {
    problem = `unrecognized arguments: ${unknown.join(" ")}`;
  }
  if (problem !== null) {
    process.stderr.write(`${USAGE}${PROG}: error: ${problem}\n`);
    return 2;
  }
  return { mirror, source: tidy(positional[0]), destination: tidy(positional[1]) };
}

function main(argv) {
  const options = parseArgs(argv);
  if (typeof options === "number") return options;
  const { mirror, source, destination } = options;

  const fail = (message) => {
    process.stderr.write(`error: ${message}\n`);
    return 1;
  };

  const found = stat(source);
  if (!found) return fail(`source does not exist: ${source}`);
  if (!found.isDirectory()) return fail(`source is not a directory: ${source}`);

  try {
    if (mirror && stat(destination)?.isDirectory()) {
      const src = fs.realpathSync.native(source);
      const dst = fs.realpathSync.native(destination);
      if (contains(src, dst) || contains(dst, src)) {
        return fail(`source and destination overlap: ${source} and ${destination}`);
      }
      prune(source, destination);
    }
    const failures = copyTree(source, destination);
    if (failures.length > 0) return fail(`copy failed: ${failures.join("; ")}`);
  } catch (err) {
    return fail(`copy failed: ${err.message}`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
