// Tests for content/skills/regenerate-module/scripts/copy-folder.mjs. The cases run in order and
// build their folder trees in a temporary folder.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { assertBytes, harness, scriptPath, tempDir, write } from "./helpers.mjs";

const { run, testStdout, testExit } = harness("copy-folder.mjs");
const tmp = tempDir();

const testFile = (description, file, want) =>
  test(description, () => assertBytes(fs.readFileSync(file), Buffer.from(want)));

const testGone = (description, file) =>
  test(description, () => assert.equal(fs.lstatSync(file, { throwIfNoEntry: false }), undefined));

const src = path.join(tmp, "src");
write(path.join(src, "a.txt"), "alpha\n");
write(path.join(src, "sub", "b.txt"), "beta\n");

// 1. Fresh copy: destination (with missing parents) is created.
const fresh = path.join(tmp, "deep", "fresh");
testStdout("fresh copy exits 0, silent", "", src, fresh);
testFile("fresh copy: top-level file", path.join(fresh, "a.txt"), "alpha\n");
testFile("fresh copy: nested file", path.join(fresh, "sub", "b.txt"), "beta\n");

// 2. Bad sources are hard errors.
testExit("missing source exits 1", 1, path.join(tmp, "absent"), fresh);
testExit("source that is a file exits 1", 1, path.join(src, "a.txt"), fresh);

// 3. Usage errors.
testExit("no args exits 2", 2);
testExit("one arg exits 2", 2, src);
testExit("three args exit 2", 2, src, fresh, fresh);
testExit("an unknown option exits 2", 2, "--force", src, fresh);
testExit("the removed --mirror option exits 2", 2, "--mirror", src, fresh);
testExit("--help exits 0", 0, "--help");

// 4. An existing destination: what the source does not hold is deleted, the rest is replaced.
const mirror = path.join(tmp, "mirror");
write(path.join(mirror, "a.txt"), "stale\n");
write(path.join(mirror, "gone.txt"), "left by an earlier copy\n");
write(path.join(mirror, "gone", "deep", "c.txt"), "left by an earlier copy\n");
write(path.join(mirror, "sub", "old.txt"), "left by an earlier copy\n");
testStdout("mirror copy exits 0, silent", "", src, mirror);
testFile("mirror: same-name file overwritten", path.join(mirror, "a.txt"), "alpha\n");
testFile("mirror: nested file copied", path.join(mirror, "sub", "b.txt"), "beta\n");
testGone("mirror: stale file deleted", path.join(mirror, "gone.txt"));
testGone("mirror: stale folder deleted", path.join(mirror, "gone"));
testGone("mirror: stale file in a kept folder deleted", path.join(mirror, "sub", "old.txt"));

// 5. A file where the source has a folder, and a folder where it has a file.
const swapped = path.join(tmp, "swapped");
write(path.join(swapped, "sub"), "a file named like the source folder\n");
write(path.join(swapped, "a.txt", "inner.txt"), "a folder named like the source file\n");
testStdout("mirror over swapped kinds exits 0", "", src, swapped);
testFile("mirror: folder replaces a file", path.join(swapped, "sub", "b.txt"), "beta\n");
testFile("mirror: file replaces a folder", path.join(swapped, "a.txt"), "alpha\n");

// 6. Nothing is deleted or created when the source is bad or the folders overlap.
const kept = path.join(tmp, "kept");
write(path.join(kept, "mine.txt"), "keep me\n");
testExit("mirror from a missing source exits 1", 1, path.join(tmp, "absent"), kept);
testFile("mirror: a missing source deletes nothing", path.join(kept, "mine.txt"), "keep me\n");
testExit("mirror onto the source itself exits 1", 1, src, src);
testExit("mirror into a folder of the source exits 1", 1, src, path.join(src, "sub"));
testExit("mirror into a parent of the source exits 1", 1, src, tmp);
testExit(
  "mirror into a missing folder of the source exits 1",
  1,
  src,
  path.join(src, "sub", "new", "deep"),
);
testFile(
  "mirror: overlapping folders delete nothing in the source",
  path.join(src, "sub", "b.txt"),
  "beta\n",
);
testFile(
  "mirror: overlapping folders delete nothing in the destination",
  path.join(kept, "mine.txt"),
  "keep me\n",
);
test("overlapping folders create nothing in the source", () => {
  assert.deepEqual(fs.readdirSync(src).sort(), ["a.txt", "sub"]);
  assert.deepEqual(fs.readdirSync(path.join(src, "sub")), ["b.txt"]);
});

// 7. A link in the destination is removed instead of copied through.
const outside = path.join(tmp, "outside");
write(path.join(outside, "theirs.txt"), "not ours\n");
const linked = path.join(tmp, "linked");
fs.mkdirSync(linked);
let canLink = true;
try {
  fs.symlinkSync(outside, path.join(linked, "sub"), "dir");
} catch {
  canLink = false;
}
if (!canLink) {
  test("mirror: links", { skip: "this platform cannot create links here" }, () => {});
} else {
  testStdout("mirror over a linked folder exits 0", "", src, linked);
  testFile("mirror: the link became a real folder", path.join(linked, "sub", "b.txt"), "beta\n");
  testGone("mirror: nothing was written through the link", path.join(outside, "b.txt"));
  testFile(
    "mirror: the link's target is untouched",
    path.join(outside, "theirs.txt"),
    "not ours\n",
  );

  // A link in the source that leads to the destination's own file: the file must survive.
  const self = path.join(tmp, "self");
  const only = write(path.join(self, "dst", "only.txt"), "the only copy\n");
  fs.mkdirSync(path.join(self, "src"));
  fs.symlinkSync(only, path.join(self, "src", "only.txt"), "file");
  test("a source link to the destination's own file does not delete it", () => {
    run(path.join(self, "src"), path.join(self, "dst"));
    assertBytes(fs.readFileSync(only), Buffer.from("the only copy\n"));
  });
}

// 8. A named pipe in the source is an error. Reading it would wait forever, so the copy runs
// under a time limit: a script that tries ends the case instead of hanging the suite.
const piped = path.join(tmp, "piped");
write(path.join(piped, "src", "a.txt"), "alpha\n");
const madePipe =
  process.platform !== "win32" &&
  spawnSync("mkfifo", [path.join(piped, "src", "pipe")]).status === 0;
if (!madePipe) {
  test("a named pipe in the source", { skip: "this platform cannot create one here" }, () => {});
} else {
  test("a named pipe in the source exits 1", () => {
    const { status, stderr } = spawnSync(
      process.execPath,
      [scriptPath("copy-folder.mjs"), path.join(piped, "src"), path.join(piped, "dst")],
      { timeout: 10000 },
    );
    assert.equal(status, 1, stderr.toString());
    assert.match(stderr.toString(), /^error: copy failed: not a file or a folder: .*pipe\n$/);
  });
}

// 9. What an earlier copy left read-only is replaced or deleted by the next copy. One case, so
// that the folders are writable again for the cleanup whatever fails.
test("a second copy replaces and deletes read-only files and folders", () => {
  const from = path.join(tmp, "locked");
  const to = path.join(tmp, "locked-copy");
  const folders = ["vault", "old"].flatMap((name) => [path.join(from, name), path.join(to, name)]);
  const copyOk = () => {
    const { status, stderr } = run(from, to);
    assert.equal(status, 0, stderr.toString());
  };
  const modeOf = (file) => fs.statSync(file).mode & 0o777;
  const posix = process.platform !== "win32"; // Windows keeps only a read-only flag on files

  fs.chmodSync(write(path.join(from, "a.txt"), "one\n"), 0o444);
  fs.chmodSync(write(path.join(from, "vault", "b.txt"), "two\n"), 0o444);
  fs.chmodSync(write(path.join(from, "old", "c.txt"), "three\n"), 0o444);
  try {
    fs.chmodSync(path.join(from, "vault"), 0o555);
    fs.chmodSync(path.join(from, "old"), 0o555);
    copyOk();
    if (posix) {
      assert.equal(modeOf(path.join(to, "a.txt")), 0o444);
      assert.equal(modeOf(path.join(to, "vault")), 0o555);
    }

    // The source changes: a file is rewritten, a file is added, a folder is gone.
    fs.rmSync(path.join(from, "a.txt"), { force: true });
    fs.chmodSync(write(path.join(from, "a.txt"), "one, changed\n"), 0o444);
    fs.chmodSync(path.join(from, "vault"), 0o755);
    fs.chmodSync(write(path.join(from, "vault", "new.txt"), "four\n"), 0o444);
    fs.chmodSync(path.join(from, "vault"), 0o555);
    fs.chmodSync(path.join(from, "old"), 0o755);
    fs.rmSync(path.join(from, "old"), { recursive: true, force: true });
    copyOk();

    assertBytes(fs.readFileSync(path.join(to, "a.txt")), Buffer.from("one, changed\n"));
    assertBytes(fs.readFileSync(path.join(to, "vault", "b.txt")), Buffer.from("two\n"));
    assertBytes(fs.readFileSync(path.join(to, "vault", "new.txt")), Buffer.from("four\n"));
    assert.equal(fs.existsSync(path.join(to, "old")), false);
    if (posix) {
      assert.equal(modeOf(path.join(to, "a.txt")), 0o444);
      assert.equal(modeOf(path.join(to, "vault")), 0o555);
    }
  } finally {
    for (const folder of folders) if (fs.existsSync(folder)) fs.chmodSync(folder, 0o755);
  }
});
