// Shared helpers for the suites of the regenerate-module scripts. Every case starts the real
// script in a child process, with no shell, and compares bytes, so a suite proves the same
// thing on every platform the skill supports.
//
// CI also runs these suites on Node 18, the oldest version the scripts support.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.join(HERE, "fixtures");
const SCRIPTS = path.join(HERE, "..", "..", "content", "skills", "regenerate-module", "scripts");

export const scriptPath = (name) => path.join(SCRIPTS, name);

/** The expected output in expected/<name>.txt. */
export const expected = (name) => fs.readFileSync(path.join(HERE, "expected", `${name}.txt`));

/** A temporary folder that is deleted when the test file is done. */
export function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "regenerate-module-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Write a file, with its parent folders; returns its path. */
export function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}

/** Compare two buffers byte for byte; a mismatch is reported as text. */
export function assertBytes(actual, want) {
  if (!actual.equals(want)) {
    assert.equal(actual.toString(), want.toString());
    assert.deepEqual(actual, want); // they differ only in bytes that are not valid UTF-8
  }
}

/** The helpers bound to one script. */
export function harness(name) {
  const script = scriptPath(name);

  /** { status, stdout, stderr }, the streams as buffers. */
  const run = (...args) => spawnSync(process.execPath, [script, ...args]);

  /** One test: exit 0 and stdout matching `want` exactly. */
  const testStdout = (description, want, ...args) =>
    test(description, () => {
      const { status, stdout, stderr } = run(...args);
      assert.equal(status, 0, stderr.toString());
      assertBytes(stdout, Buffer.from(want));
    });

  /** One test: the exit code. */
  const testExit = (description, want, ...args) =>
    test(description, () => {
      const { status, stderr } = run(...args);
      assert.equal(status, want, stderr.toString());
    });

  return { run, testStdout, testExit };
}
