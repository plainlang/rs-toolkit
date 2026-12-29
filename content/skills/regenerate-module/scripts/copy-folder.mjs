#!/usr/bin/env node
// Make one folder an exact copy of another, recursively.
//
// Usage: copy-folder.mjs <source> <destination>
//
// The destination folder and its missing parents are created. If the
// destination already exists, whatever it holds and the source does not is
// deleted first, so nothing from an earlier copy is left behind, and files
// with the same name are replaced. A link in the destination is deleted,
// never copied through. Links in the source are followed. File and folder
// modes are kept, modification times are not. A file or folder that an
// earlier copy left read-only is still replaced or deleted. A source entry
// that is neither a file nor a folder, such as a named pipe, is an error.
//
// A source and destination that are the same folder, or one inside the other,
// are refused before anything is created or deleted. The copy stops at the
// first failure and leaves what it copied until then.
//
// Exits 0 on success, 1 on error (source missing or not a directory,
// overlapping folders, a failed copy or delete), 2 on a usage error.
//
// Zero dependencies, Node >= 18. The copy is written out by hand because
// fs.cpSync is experimental before Node 22.3.

import fs from "node:fs";
import path from "node:path";

const USAGE = "usage: copy-folder.mjs <source> <destination>\n";
const HELP = `${USAGE}
Make the destination folder an exact copy of the source folder.
Whatever the destination holds and the source does not is deleted.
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

/** Let the owner change what `folder` holds: an earlier copy may have left it read-only. */
function unlock(folder) {
  const { mode } = fs.statSync(folder);
  if ((mode & 0o700) !== 0o700) fs.chmodSync(folder, mode | 0o700);
}

/** Delete `target` and all it holds. A link is deleted, not followed. */
function remove(target) {
  if (fs.lstatSync(target).isDirectory()) {
    unlock(target);
    for (const entry of fs.readdirSync(target)) remove(inside(target, entry));
    fs.rmdirSync(target);
  } else {
    fs.unlinkSync(target);
  }
}

/** Delete what `destination` holds and `source` does not hold as the same kind of entry. */
function prune(source, destination) {
  unlock(destination);
  for (const entry of fs.readdirSync(destination)) {
    const target = inside(destination, entry);
    const twin = stat(inside(source, entry));
    const found = fs.lstatSync(target);
    if (found.isDirectory() && twin?.isDirectory()) {
      prune(inside(source, entry), target);
    } else if (found.isDirectory() || found.isSymbolicLink() || !twin?.isFile()) {
      // A link goes too: copying into a linked folder would write outside the destination.
      remove(target);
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
  } else if (!found.isFile()) {
    // Reading a named pipe would wait forever, a device file might never end.
    throw new Error(`not a file or a folder: ${source}`);
  } else {
    // A file that an earlier copy left read-only cannot be written over as it is. It is not
    // deleted first: a link in the source may lead to this very file.
    const old = stat(destination);
    if (old && !(old.mode & 0o200)) fs.chmodSync(destination, old.mode | 0o200);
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
  if (args.length !== 2 || args.some((arg) => arg.startsWith("-"))) {
    process.stderr.write(USAGE);
    return 2;
  }

  const fail = (message) => {
    process.stderr.write(`error: ${message}\n`);
    return 1;
  };
  const [source, destination] = args;
  try {
    if (!stat(source)) return fail(`source does not exist: ${source}`);
    if (!stat(source).isDirectory()) return fail(`source is not a directory: ${source}`);

    const [src, dst] = [realPath(source), realPath(destination)];
    if (contains(src, dst) || contains(dst, src)) {
      return fail(`source and destination overlap: ${source} and ${destination}`);
    }
    if (stat(destination)?.isDirectory()) prune(source, destination);
    copy(source, destination);
  } catch (err) {
    return fail(`copy failed: ${err.message}`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
