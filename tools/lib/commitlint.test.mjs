// The tests for the commitlint configuration, and for the rule that rejects ASCII control bytes.
//
// The failure these exist to catch is silent: a PowerShell double-quoted string turns a backtick
// into an escape, so `` `t ``, `` `f ``, `` `v `` and `` `e `` become a literal byte in the commit
// message instead of the two characters a reader typed. Conventional Commits accepts such a
// message, so only the rule below rejects it — and the end-to-end cases drive the real commitlint
// CLI, because the rule is only worth anything if the installed configuration actually loads it.

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { findControlCharCode, noControlCharsRule } from "../../commitlint.config.mjs";
import { toolEntryPoint } from "./npm-tool.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Runs the real commitlint CLI over one commit message passed on standard input.
 *
 * @param {string} message Commit message to check.
 * @returns {{status: number | null, output: string}} Exit status and combined output.
 */
function runCommitlint(message) {
  const entryPoint = toolEntryPoint(ROOT, "@commitlint/cli", "commitlint");
  const result = spawnSync(process.execPath, [entryPoint], {
    cwd: ROOT,
    input: message,
    encoding: "utf8",
  });

  assert.equal(result.error, undefined, `commitlint could not start: ${result.error}`);
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

// --- The rule, as a function of one string -------------------------------------

// LF and CR are the line endings every commit message has, so a rule that rejected them would
// reject every commit. Backticks and a `token: value` line are ordinary body text, not footers.
test("clean text with LF, CRLF, backticks and a colon line is accepted", () => {
  assert.equal(findControlCharCode("feat: add `thing`\n\nNote: this is body text\n"), null);
  assert.equal(findControlCharCode("feat: add `thing`\r\n\r\nNote: this is body text\r\n"), null);
  assert.deepEqual(noControlCharsRule({ raw: "feat: add `thing`\n\nNote: text\n" }), [true]);
});

// Each byte is one PowerShell double-quoted backtick escape with its own code point, and the
// message names the code in hexadecimal so the corrupted byte can be found in the message.
test("every disallowed control byte is rejected with its hexadecimal code", () => {
  /** @type {[string, number, string][]} */
  const cases = [
    ["TAB", 0x09, "0x09"],
    ["BS", 0x08, "0x08"],
    ["VT", 0x0b, "0x0b"],
    ["FF", 0x0c, "0x0c"],
    ["ESC", 0x1b, "0x1b"],
    ["BEL", 0x07, "0x07"],
    ["NUL", 0x00, "0x00"],
    ["DEL", 0x7f, "0x7f"],
  ];

  for (const [name, code, hex] of cases) {
    const raw = `feat: add ${String.fromCharCode(code)}thing\n`;
    assert.equal(findControlCharCode(raw), code, `${name} should be found`);

    const [valid, message] = noControlCharsRule({ raw });
    assert.equal(valid, false, `${name} should be rejected`);
    assert.ok(message !== undefined, `${name} should come with a message`);
    assert.ok(message.includes(hex), `message for ${name} should name ${hex}: ${message}`);
  }
});

// --- The installed configuration, through the real CLI -------------------------

// A non-blank body line directly before `Note:` makes `config-conventional`'s `footer-leading-blank`
// rule fire a warning, so the empty output proves the `footer-leading-blank: [0]` override is in
// effect. The CLI discovers `commitlint.config.mjs` by itself, the same way the hook and CI do.
test("commitlint accepts a Conventional Commit with backticks and a colon line", () => {
  const { status, output } = runCommitlint(
    "feat(commitlint): add `no-control-chars` rule\n\nFirst body line.\nNote: body lines may hold `backticks`.\n",
  );

  assert.equal(status, 0, output);
  assert.equal(output.trim(), "", output);
});

test("commitlint rejects a message holding a form feed and names the rule", () => {
  const { status, output } = runCommitlint("feat: add \x0cthing\n");

  assert.notEqual(status, 0, "a control byte must fail the check");
  assert.match(output, /no-control-chars/u);
  assert.match(output, /0x0c/u);
});

test("commitlint rejects a control byte in the message body", () => {
  const { status, output } = runCommitlint("feat: clean subject\n\nBody with \ttab.\n");

  assert.notEqual(status, 0, "a control byte in the body must fail the check");
  assert.match(output, /no-control-chars/u);
  assert.match(output, /0x09/u);
});
