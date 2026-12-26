// Contract tests for agent harness hook configurations.
//
// Each client installs `.githooks` when a session opens. Parsing the JSON configs and asserting
// the OpenCode plugin's `HOOKS_PATH` and `Bun.spawn` arguments catches path drift, missing
// `--local` flags, or `"shell": "bash"` regressions instead of matching unrelated comments.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseJson } from "./process.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("Claude Code installs .githooks with --local and does not force bash", () => {
  /** @type {{hooks?: {SessionStart?: Array<{hooks?: Array<{command?: string, shell?: string}>}>}}} */
  const settings = parseJson(fs.readFileSync(path.join(ROOT, ".claude", "settings.json"), "utf8"));
  const hooks = settings.hooks?.SessionStart?.flatMap((entry) => entry.hooks ?? []) ?? [];

  assert.ok(hooks.length > 0, ".claude/settings.json must define a SessionStart hook");
  assert.ok(
    hooks.some(
      (hook) =>
        typeof hook.command === "string" &&
        hook.command.includes("--local") &&
        hook.command.includes("core.hooksPath") &&
        hook.command.includes(".githooks"),
    ),
    ".claude/settings.json must run `git config --local core.hooksPath .githooks`",
  );
  assert.ok(
    hooks.every((hook) => hook.shell !== "bash"),
    '.claude/settings.json must not force `"shell": "bash"`',
  );
});

test("Antigravity installs .githooks with --local", () => {
  /** @type {{ "git-hooks"?: { SessionStart?: Array<{ command?: string }> } }} */
  const config = parseJson(fs.readFileSync(path.join(ROOT, ".agents", "hooks.json"), "utf8"));
  const hooks = config["git-hooks"]?.SessionStart ?? [];

  assert.ok(hooks.length > 0, ".agents/hooks.json must define a git-hooks SessionStart hook");
  assert.ok(
    hooks.some(
      (hook) =>
        typeof hook.command === "string" &&
        hook.command.includes("--local") &&
        hook.command.includes("core.hooksPath") &&
        hook.command.includes(".githooks"),
    ),
    ".agents/hooks.json must run `git ... config --local core.hooksPath .githooks`",
  );
});

test("OpenCode installs .githooks via HOOKS_PATH and Bun.spawn with --local", () => {
  const source = fs.readFileSync(
    path.join(ROOT, ".opencode", "plugins", "install-git-hooks.js"),
    "utf8",
  );

  assert.match(
    source,
    /const\s+HOOKS_PATH\s*=\s*["']\.githooks["']\s*;/u,
    "install-git-hooks.js must set HOOKS_PATH to .githooks",
  );
  assert.match(
    source,
    /Bun\.spawn\(\s*\[\s*["']git["'],\s*["']-C["'],\s*directory,\s*["']config["'],\s*["']--local["'],\s*["']core\.hooksPath["'],\s*HOOKS_PATH,?\s*\]/u,
    "install-git-hooks.js must pass `--local core.hooksPath HOOKS_PATH` to Bun.spawn",
  );
});
