// Tests for forge/skills/regenerate-module/scripts/copy-folder.mjs. The cases run in order and
// build their folder trees in a temporary folder.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { assertBytes, harness, tempDir, write } from "./helpers.mjs";

const { testStdout, testExit } = harness("copy-folder.mjs");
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

// 2. Merge into an existing destination: same names overwritten, extras kept.
const merged = path.join(tmp, "merged");
write(path.join(merged, "a.txt"), "stale\n");
write(path.join(merged, "extra.txt"), "keep me\n");
testStdout("merge copy exits 0, silent", "", src, merged);
testFile("merge: same-name file overwritten", path.join(merged, "a.txt"), "alpha\n");
testFile("merge: nested file copied", path.join(merged, "sub", "b.txt"), "beta\n");
testFile("merge: unrelated file kept", path.join(merged, "extra.txt"), "keep me\n");

// 3. Bad sources are hard errors.
testExit("missing source exits 1", 1, path.join(tmp, "absent"), fresh);
testExit("source that is a file exits 1", 1, path.join(src, "a.txt"), fresh);

// 4. Usage errors.
testExit("no args exits 2", 2);
testExit("one arg exits 2", 2, src);
testExit("three args exit 2", 2, src, fresh, fresh);
testExit("an abbreviated option exits 2", 2, "--mir", src, fresh);
testExit("an unknown option exits 2", 2, "--force", src, fresh);
testExit("--help exits 0", 0, "--help");

// 5. --mirror: what the source does not hold is deleted, the rest is overwritten.
const mirror = path.join(tmp, "mirror");
write(path.join(mirror, "a.txt"), "stale\n");
write(path.join(mirror, "gone.txt"), "left by an earlier copy\n");
write(path.join(mirror, "gone", "deep", "c.txt"), "left by an earlier copy\n");
write(path.join(mirror, "sub", "old.txt"), "left by an earlier copy\n");
testStdout("mirror copy exits 0, silent", "", "--mirror", src, mirror);
testFile("mirror: same-name file overwritten", path.join(mirror, "a.txt"), "alpha\n");
testFile("mirror: nested file copied", path.join(mirror, "sub", "b.txt"), "beta\n");
testGone("mirror: stale file deleted", path.join(mirror, "gone.txt"));
testGone("mirror: stale folder deleted", path.join(mirror, "gone"));
testGone("mirror: stale file in a kept folder deleted", path.join(mirror, "sub", "old.txt"));

// 6. --mirror: a file where the source has a folder, and a folder where it has a file.
const swapped = path.join(tmp, "swapped");
write(path.join(swapped, "sub"), "a file named like the source folder\n");
write(path.join(swapped, "a.txt", "inner.txt"), "a folder named like the source file\n");
testStdout("mirror over swapped kinds exits 0", "", src, swapped, "--mirror");
testFile("mirror: folder replaces a file", path.join(swapped, "sub", "b.txt"), "beta\n");
testFile("mirror: file replaces a folder", path.join(swapped, "a.txt"), "alpha\n");

// 7. --mirror into a destination that does not exist yet is a plain copy.
const created = path.join(tmp, "deep", "new");
testStdout("mirror into a missing destination exits 0", "", "--mirror", src, created);
testFile("mirror: fresh copy", path.join(created, "sub", "b.txt"), "beta\n");

// 8. --mirror deletes nothing when the source is bad or the folders overlap.
const kept = path.join(tmp, "kept");
write(path.join(kept, "mine.txt"), "keep me\n");
testExit("mirror from a missing source exits 1", 1, "--mirror", path.join(tmp, "absent"), kept);
testFile("mirror: a missing source deletes nothing", path.join(kept, "mine.txt"), "keep me\n");
testExit("mirror onto the source itself exits 1", 1, "--mirror", src, src);
testExit("mirror into a folder of the source exits 1", 1, "--mirror", src, path.join(src, "sub"));
testExit("mirror into a parent of the source exits 1", 1, "--mirror", src, tmp);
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

// 9. --mirror removes a link in the destination instead of copying through it.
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
  testStdout("mirror over a linked folder exits 0", "", "--mirror", src, linked);
  testFile("mirror: the link became a real folder", path.join(linked, "sub", "b.txt"), "beta\n");
  testGone("mirror: nothing was written through the link", path.join(outside, "b.txt"));
  testFile(
    "mirror: the link's target is untouched",
    path.join(outside, "theirs.txt"),
    "not ours\n",
  );
}

// 10. Overlapping folders are refused without --mirror too, before anything is created.
const nested = path.join(src, "sub", "new", "deep");
testExit("copy onto the source itself exits 1", 1, src, src);
testExit("copy into a folder of the source exits 1", 1, src, path.join(src, "sub"));
testExit("copy into a parent of the source exits 1", 1, src, tmp);
testExit("copy into a missing folder of the source exits 1", 1, src, nested);
testExit("mirror into a missing folder of the source exits 1", 1, "--mirror", src, nested);
test("overlapping folders create nothing in the source", () => {
  assert.deepEqual(fs.readdirSync(src).sort(), ["a.txt", "sub"]);
  assert.deepEqual(fs.readdirSync(path.join(src, "sub")), ["b.txt"]);
});
