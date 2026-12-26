// The tests for the hook check and fixer, which are the only step in the gate that reads the index.
//
// The failure they exist to catch is silent by construction: Git skips a hook it cannot run and the
// commit succeeds, so a repository can hold hooks that no commit has ever executed and every other
// step will keep reporting green. Measured here, on Windows, `git add` recorded both hooks as `100644`
// while the working-tree copies were already executable, so nothing short of asking Git would have
// noticed.
//
// Everything below is a function of a string Git printed, of bytes on disk, or of an index a real
// repository was asked to hold — and the last of those drives a real `git`, because the whole claim
// under test is what Git does, and a fabricated index would only be a claim about this file.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";

import { check, fix, parse, parseAll, problemWith } from "./hooks.mjs";

// The object name a fabricated record carries. `fix` hands it back to `git update-index
// --cacheinfo`, so it has to be a name rather than an omission.
const OBJECT = "6b2c1d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";

// A record as `git ls-files --stage` prints one: mode, object name, stage, a tab, and the path. The
// tab has to be after three fields for the record to be one at all.
const record = (mode, relative, stage = "0") => `${mode} ${OBJECT} ${stage}\t${relative}`;

/**
 * A temporary workspace holding one hook file.
 *
 * @param {string} relative Path of the hook, relative to the root.
 * @param {string} contents What the file says.
 * @returns {string} The root, which the caller removes.
 */
function workspaceWith(relative, contents) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "esp-poc-hooks-"));
  const filePath = path.join(root, relative);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
  return root;
}

// A hook Git will run: executable in the index, and naming its interpreter.
const RUNNABLE = "#!/bin/sh\nexec npm run check\n";

/**
 * A temporary Git repository holding one hook, as `git add` on Windows would leave it.
 *
 * A real repository rather than a fabricated index, because the claim under test is what
 * `git update-index --chmod=+x` does — the mode it holds afterwards, and what it leaves staged — and
 * the only way to know either is to ask Git.
 *
 * @param {string} relative Path of the hook, relative to the root.
 * @param {string} contents What the file says.
 * @returns {string} The root, which the caller removes.
 */
function repositoryWith(relative, contents) {
  const root = workspaceWith(relative, contents);

  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).status === 0;

  assert.ok(git("init", "--quiet"), "could not create a repository to test against");

  return root;
}

/**
 * The mode Git's index holds a path at, or `null` for a path the index does not have.
 *
 * @param {string} root Repository root.
 * @param {string} relative Path, relative to the root.
 * @returns {string | null} The mode, or `null` when the path is not in the index.
 */
function modeInIndex(root, relative) {
  const listed = spawnSync("git", ["ls-files", "--stage", "--", relative], {
    cwd: root,
    encoding: "utf8",
  });

  if (listed.status !== 0) {
    return null;
  }

  const [record] = listed.stdout.split("\n").filter(Boolean);

  return record === undefined ? null : record.split(/\s+/u)[0];
}

/**
 * Writes a blob into a temporary Git repository's object database and returns its hash.
 *
 * @param {string} root Repository root.
 * @param {string} contents Blob bytes as UTF-8 text.
 * @returns {string} The Git object hash.
 */
function hashBlob(root, contents) {
  const hashed = spawnSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: root,
    encoding: "utf8",
    input: contents,
  });

  assert.equal(hashed.status, 0, "could not hash a blob for the test index");
  return hashed.stdout.trim();
}

/**
 * Unmerged index entries Git reports for a path.
 *
 * @param {string} root Repository root.
 * @param {string} relative Path, relative to the root.
 * @returns {string} Raw `git ls-files --unmerged` output.
 */
function unmergedEntries(root, relative) {
  const listed = spawnSync("git", ["ls-files", "--unmerged", "--", relative], {
    cwd: root,
    encoding: "utf8",
  });

  assert.equal(listed.status, 0, "could not read unmerged index entries");
  return listed.stdout;
}

/**
 * Runs an async step while capturing what it writes to `process.stderr`.
 *
 * @template T
 * @param {() => Promise<T>} action Step to execute.
 * @returns {Promise<{result: T, stderr: string}>} The step's return value and captured stderr.
 */
async function captureStderr(action) {
  let stderr = "";
  const originalWrite = process.stderr.write.bind(process.stderr);

  /**
   * @param {string | Uint8Array} chunk Chunk written to stderr.
   * @returns {boolean} Always true for the in-memory capture.
   */
  const intercept = (chunk) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  };

  process.stderr.write = /** @type {typeof process.stderr.write} */ (intercept);
  try {
    const result = await action();
    return { result, stderr };
  } finally {
    process.stderr.write = originalWrite;
  }
}

// --- Parsing what Git printed --------------------------------------------------

// Two hooks and two records, which is the shape the step sees on a healthy checkout. `-z` is what
// keeps a record intact, so the parse is over a NUL-separated string rather than over lines.
test("every tracked hook is read out of the records", () => {
  const found = parseAll(
    [record("100755", ".githooks/pre-commit"), record("100755", ".githooks/commit-msg")].join("\0"),
  );

  assert.deepEqual(found, [
    {
      relative: ".githooks/commit-msg",
      mode: "100755",
      object: OBJECT,
      stage: "0",
    },
    { relative: ".githooks/pre-commit", mode: "100755", object: OBJECT, stage: "0" },
  ]);
});

// Conflict entries carry stages `1` (base), `2` (ours), and `3` (theirs). Keeping the stage field
// on parsed records is what lets both `check` and `fix` refuse conflicted hooks instead of
// flattening them.
test("conflict stages are preserved by parse and sorted deterministically by parseAll", () => {
  assert.equal(parse(record("100644", ".githooks/pre-commit", "1")).stage, "1");
  assert.equal(parse(record("100644", ".githooks/pre-commit", "2")).stage, "2");
  assert.equal(parse(record("100755", ".githooks/pre-commit", "3")).stage, "3");

  const found = parseAll(
    [
      record("100755", ".githooks/pre-commit", "3"),
      record("100644", ".githooks/pre-commit", "1"),
      record("100644", ".githooks/pre-commit", "2"),
    ].join("\0"),
  );

  assert.deepEqual(found, [
    { relative: ".githooks/pre-commit", mode: "100644", object: OBJECT, stage: "1" },
    { relative: ".githooks/pre-commit", mode: "100644", object: OBJECT, stage: "2" },
    { relative: ".githooks/pre-commit", mode: "100755", object: OBJECT, stage: "3" },
  ]);
});

// The object name is what `fix` hands back to `git update-index --cacheinfo`, so a record that lost
// it would leave the fixer with no way to write an entry that changes only the mode.
test("the object name is read out of the record", () => {
  assert.equal(parse(record("100644", ".githooks/pre-commit")).object, OBJECT);
});

// The records come back sorted, so the failure a run prints is in the same order every time rather
// than in whatever order the filesystem happened to answer in.
test("the hooks come back sorted by path", () => {
  const found = parseAll(
    [record("100755", ".githooks/pre-commit"), record("100755", ".githooks/commit-msg")].join("\0"),
  );

  assert.deepEqual(
    found.map((hook) => hook.relative),
    [".githooks/commit-msg", ".githooks/pre-commit"],
  );
});

// An empty answer is a repository holding no hooks, which is a failure rather than a pass: a commit
// that finds no hook runs no gate. The step reports it; all this has to agree is that nothing is
// invented from an empty string.
test("no records means no hooks", () => {
  assert.deepEqual(parseAll(""), []);
  assert.deepEqual(parseAll("\0"), []);
});

// The tab is the only thing separating the mode from the path, and a record without one is output this
// step cannot read. Saying so beats reading `undefined` as a mode and reporting it as a missing bit.
test("a record with no path in it is refused", () => {
  assert.throws(() => parse("100755 deadbeef 0"), /no path in it/);
});

// A path is whatever follows the tab, spaces included. Splitting a record on whitespace instead is
// what would break on a directory holding a space in its name, and `git ls-files` is quoting nothing.
test("a path holding a space survives the parse", () => {
  const found = parse(record("100755", ".githooks/a hook with spaces"));

  assert.equal(found.relative, ".githooks/a hook with spaces");
  assert.equal(found.mode, "100755");
});

// --- The two failures, one at a time -------------------------------------------

// The one this step was written for: the index says Git will not run it, however executable the
// working-tree copy looks. Windows is where this is produced, because it has no bit to record.
test("a hook the index does not hold executable is reported", () => {
  const root = workspaceWith(".githooks/pre-commit", RUNNABLE);

  try {
    const problem = problemWith({ relative: ".githooks/pre-commit", mode: "100644" }, root);

    assert.match(problem, /100644 in the index, so Git will not run it/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The other failure, and it is independent of the mode: a file can be executable in the index and
// still have no interpreter, which an edit that dropped the first line would leave behind.
test("a hook with no interpreter line is reported even when it is executable", () => {
  const root = workspaceWith(".githooks/pre-commit", "exec npm run check\n");

  try {
    const problem = problemWith({ relative: ".githooks/pre-commit", mode: "100755" }, root);

    assert.match(problem, /no interpreter to run it with/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The honest answer for both: nothing is wrong, and the check says so rather than passing silently
// on a file it never opened.
test("a runnable hook has no problem", () => {
  const root = workspaceWith(".githooks/commit-msg", RUNNABLE);

  try {
    assert.equal(problemWith({ relative: ".githooks/commit-msg", mode: "100755" }, root), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A hook Git tracks and the worktree no longer holds is not one this repository can run, and saying
// "could not be read" is more useful than passing on a file that is not there.
test("a tracked hook that is not on disk is reported", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "esp-poc-hooks-"));

  try {
    const problem = problemWith({ relative: ".githooks/pre-commit", mode: "100755" }, root);

    assert.match(problem, /tracked but could not be read/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// --- The one thing a shell would have caught -----------------------------------

// A CRLF first line ends in a carriage return, so a byte-exact comparison against `#!/bin/sh` fails
// on a file that is otherwise perfect. That is not a hypothetical on this repository: it is Windows,
// and it is why the `eol` step exists. Reading the line has to tolerate the ending Git is about to
// convert anyway, or the check fails on every fresh clone there.
test("a CRLF line ending does not make a good hook look broken", () => {
  const root = workspaceWith(".githooks/pre-commit", "#!/bin/sh\r\nexec npm run check\r\n");

  try {
    assert.equal(problemWith({ relative: ".githooks/pre-commit", mode: "100755" }, root), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// --- The fixer, against a repository Git agrees with -----------------------------

// The mode Windows leaves behind, and the case the fixer was written for: `git add` records `100644`
// however executable the working-tree copy looks, so the step has something to repair on exactly the
// platform where the hook is most likely to be added.
test("the fixer sets the bit Git's index is missing", async () => {
  const root = repositoryWith(".githooks/pre-commit", RUNNABLE);

  try {
    spawnSync("git", ["add", ".githooks/pre-commit"], { cwd: root });

    const before = modeInIndex(root, ".githooks/pre-commit");
    assert.ok(before === "100644" || before === "100755", "`git add` recorded a mode to repair");

    await fix(root);

    assert.equal(modeInIndex(root, ".githooks/pre-commit"), "100755");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// What makes the repair worth automating, and what makes it safe: the mode changes and the content
// does not. A hook staged at one revision and then edited in the worktree must still hold the staged
// revision after `fix` — `git update-index --chmod=+x <path>` does not, which is measured in
// `tools/lib/hooks.mjs` and is why the fixer uses `--cacheinfo` instead.
test("the fixer changes the mode without staging the file's contents", async () => {
  const root = repositoryWith(".githooks/pre-commit", RUNNABLE);

  try {
    spawnSync("git", ["add", ".githooks/pre-commit"], { cwd: root });

    const edited = `${RUNNABLE}# edited\n`;
    fs.writeFileSync(path.join(root, ".githooks/pre-commit"), edited);

    await fix(root);

    assert.equal(modeInIndex(root, ".githooks/pre-commit"), "100755");
    assert.equal(
      spawnSync("git", ["cat-file", "-p", ":.githooks/pre-commit"], {
        cwd: root,
        encoding: "utf8",
      }).stdout,
      RUNNABLE,
      "the index should still hold what was staged, not the edit",
    );
    assert.equal(fs.readFileSync(path.join(root, ".githooks/pre-commit"), "utf8"), edited);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The repair is sticky, so it is a fix rather than something to remember on the next commit: a later
// `git add` of the same path keeps the bit the fixer set.
//
// This is the test that caught the repair being half of itself. `--cacheinfo` on its own holds on
// Windows, which has no executable bit to read back, and does not hold on Linux, where `git add`
// takes the mode from the file again — measured in WSL: `--cacheinfo` to `100755`, then `git add`,
// gives `100644`. So the fixer marks the file executable as well as writing the index, and this
// asserts the outcome rather than either half of how it gets there.
test("the bit the fixer sets survives a later add", async () => {
  const root = repositoryWith(".githooks/pre-commit", RUNNABLE);

  try {
    spawnSync("git", ["add", ".githooks/pre-commit"], { cwd: root });

    await fix(root);
    spawnSync("git", ["add", ".githooks/pre-commit"], { cwd: root });

    assert.equal(modeInIndex(root, ".githooks/pre-commit"), "100755");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A repository with nothing wrong is a pass rather than an error, and the fixer says so instead of
// running a command per hook to discover there was no work.
test("the fixer passes on a repository with nothing to repair", async () => {
  const root = repositoryWith(".githooks/pre-commit", RUNNABLE);

  try {
    spawnSync("git", ["add", "--chmod=+x", ".githooks/pre-commit"], { cwd: root });

    assert.equal(await fix(root), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A hook with no interpreter cannot be repaired by setting a bit, and a fixer that reported success
// on it would be the silent failure this step exists to catch. It fails rather than passing.
test("the fixer fails on a hook it cannot repair", async () => {
  const root = repositoryWith(".githooks/pre-commit", "exec npm run check\n");

  try {
    spawnSync("git", ["add", ".githooks/pre-commit"], { cwd: root });

    assert.equal(await fix(root), false);
    assert.equal(modeInIndex(root, ".githooks/pre-commit"), "100755");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// During a merge or rebase conflict, `git ls-files --stage` returns stages 1/2/3 for the conflicted
// hook. Both `check` and `fix` must refuse non-zero stages up front so `fix` never runs
// `git update-index --cacheinfo` and collapses conflict entries into stage 0.
test("check and fix refuse unmerged conflict stages without mutating the index", async () => {
  const root = repositoryWith(".githooks/pre-commit", RUNNABLE);

  try {
    const base = hashBlob(root, "#!/bin/sh\necho base\n");
    const ours = hashBlob(root, "#!/bin/sh\necho ours\n");
    const theirs = hashBlob(root, "#!/bin/sh\necho theirs\n");

    const indexInfo = [
      `100644 ${base} 1\t.githooks/pre-commit`,
      `100644 ${ours} 2\t.githooks/pre-commit`,
      `100755 ${theirs} 3\t.githooks/pre-commit`,
      "",
    ].join("\n");

    const loaded = spawnSync("git", ["update-index", "--index-info"], {
      cwd: root,
      encoding: "utf8",
      input: indexInfo,
    });
    assert.equal(loaded.status, 0, "could not seed conflicted index stages");

    const beforeUnmerged = unmergedEntries(root, ".githooks/pre-commit");
    assert.equal(
      beforeUnmerged.trim().split("\n").length,
      3,
      "index should hold stages 1, 2, and 3 before running the gate",
    );

    const checkRun = await captureStderr(() => check(root));
    assert.equal(checkRun.result, false);
    assert.match(checkRun.stderr, /unresolved index conflicts/u);
    assert.match(checkRun.stderr, /\.githooks\/pre-commit \(stages 1, 2, 3\)/u);

    const fixRun = await captureStderr(() => fix(root));
    assert.equal(fixRun.result, false);
    assert.match(fixRun.stderr, /unresolved index conflicts/u);
    assert.match(fixRun.stderr, /\.githooks\/pre-commit \(stages 1, 2, 3\)/u);
    assert.equal(
      unmergedEntries(root, ".githooks/pre-commit"),
      beforeUnmerged,
      "fix must leave conflicted index entries intact instead of running --cacheinfo",
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
