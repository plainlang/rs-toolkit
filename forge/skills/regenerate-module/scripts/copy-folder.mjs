#!/usr/bin/env node
// Copy the complete contents of one folder into another, recursively.
//
// Usage: copy-folder.mjs [--mirror] <source> <destination>
//
// The destination folder and its missing parents are created. If the
// destination already exists, the source contents are merged into it and
// files with the same name are overwritten. Links in the source are followed.
// File and folder modes are kept, modification times are not.
//
// --mirror makes the destination an exact copy: whatever it holds and the
// source does not is deleted first, so nothing from an earlier copy is left
// behind. A link in the destination is deleted too, never copied through.
//
// A source and destination that are the same folder, or one inside the other,
// are refused before anything is created or deleted, with or without --mirror.
// The copy stops at the first failure and leaves what it copied until then.
//
// Exits 0 on success, 1 on error (source missing or not a directory,
// overlapping folders, a failed copy or delete), 2 on a usage error.
//
// Zero dependencies, Node >= 18. The copy is written out by hand because
// fs.cpSync is experimental before Node 22.3.

import fs from "node:fs";
import path from "node:path";

const USAGE = "usage: copy-folder.mjs [--mirror] <source> <destination>\n";
const HELP = `${USAGE}
Copy the contents of the source folder into the destination folder.
--mirror also deletes from the destination whatever the source does not hold.
`;

/** What `file` is, links followed; undefined when it does not exist. */
const stat = (file) => fs.statSync(file, { throwIfNoEntry: false });

/** `name` inside `folder`. Unlike path.join, keeps a `..` that follows a linked folder. */
const inside = (folder, name) => folder + path.sep + name;

/** The real path of `file`, or the one it would get if it were created now. */
function realPath(file) {
  try {
    return fs.realpathSync.native(file);
  } catch (err) {
    const parent = path.dirname(file);
    if (parent === file) throw err;
    return path.join(realPath(parent), path.basename(file));
  }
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
    if (found.isDirectory()) {
      if (twin?.isDirectory()) prune(inside(source, entry), target);
      else fs.rmSync(target, { recursive: true });
    } else if (found.isSymbolicLink() || !twin?.isFile()) {
      // Copying into a linked folder would write outside the destination.
      fs.unlinkSync(target);
    }
  }
}

function copy(source, destination) {
  const found = fs.statSync(source);
  if (found.isDirectory()) {
    fs.mkdirSync(destination, { recursive: true });
    for (const entry of fs.readdirSync(source)) {
      copy(inside(source, entry), inside(destination, entry));
    }
  } else {
    fs.copyFileSync(source, destination);
  }
  // Last, so that a read-only folder can still be filled.
  fs.chmodSync(destination, found.mode & 0o7777);
}

function main(args) {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(HELP);
    return 0;
  }
  const mirror = args.includes("--mirror");
  const paths = args.filter((arg) => arg !== "--mirror");
  if (paths.length !== 2 || paths.some((arg) => arg.startsWith("-"))) {
    process.stderr.write(USAGE);
    return 2;
  }

  const fail = (message) => {
    process.stderr.write(`error: ${message}\n`);
    return 1;
  };
  const [source, destination] = paths;
  try {
    if (!stat(source)) return fail(`source does not exist: ${source}`);
    if (!stat(source).isDirectory()) return fail(`source is not a directory: ${source}`);

    const [src, dst] = [realPath(source), realPath(destination)];
    if (contains(src, dst) || contains(dst, src)) {
      return fail(`source and destination overlap: ${source} and ${destination}`);
    }
    if (mirror && stat(destination)?.isDirectory()) prune(source, destination);
    copy(source, destination);
  } catch (err) {
    return fail(`copy failed: ${err.message}`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
