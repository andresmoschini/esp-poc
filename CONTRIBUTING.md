# Contributing

Two files, one job each. The **README** is for arriving: what the project is, what you need, how to
get it onto a board. Rules live only in [AGENTS.md](AGENTS.md) and this file; technical reference
lives in [docs/esp32-notes.md](docs/esp32-notes.md).

## The gate

```sh
npm run fix                         # every fixer, in the one order that works
npm run check                       # the whole gate — the same thing CI runs
npm run verify                      # runs fix, then check (local/agent shortcut; CI and pre-commit run check)
node tools/gate.mjs check <step...> # a subset of gate steps in canonical order (local only)
```

`fix` rewrites files, so read the diff. `check` is read-only. Locally, `npm run verify` runs `fix`
followed by `check` (short-circuiting only on missing or stale Node tooling, so `check` still
surfaces every remaining failure after an unfixable error) and returns non-zero if either phase
fails. Passing step names to `check` (`node tools/gate.mjs check <step...>` or
`npm run check -- <step...>`) runs only those steps in their canonical `GATE` order, lists the
skipped steps, and warns that a partial run does not replace the full gate. `check`, `fix`, and
`verify` refuse to start until the Node tooling matches `package-lock.json` _by content_, so a fresh
clone begins with `npm run setup`. Do not work around the guard or run only the Rust half.

`clippy --fix` is deliberately excluded from `fix`: it rewrites code that needs a human to read the
diff. Run it by hand:

```sh
cargo clippy --fix --workspace --allow-dirty --allow-staged -- -D warnings
```

The `pre-commit` hook runs `npm run check`, `pre-merge-commit` refuses merge commits outside `main`,
and `commit-msg` stamps session trailers and checks the message against commitlint. All three live
in `.githooks/`; [The hooks](#the-hooks) says how they get installed, what they cost, and how to
tell that Git is not running them at all.

Things outside the tree stay outside the gate on purpose: commit messages
(`.github/workflows/commitlint.yml`), commit parentage (`.github/workflows/linear-history.yml`), and
the weekly Node tooling vulnerability audit (`.github/workflows/audit.yml`, which needs the
network).

## Adding a step to the gate

Edit the `GATE` array in `tools/gate.mjs`. Never add a check outside `npm run check`:
`.github/workflows/ci.yml` runs `npm run check` and nothing else, with no `paths-ignore`, so the
array is the single definition of green. Do not quote the gate's step count in prose — the summary
line reports it. If the new step can fix what it finds, add it to `FIX` as well — and read that
array's comment first, because its order is not presentation: the fixers write the same files the
gate only reads.

The properties the array has to keep:

- **Every step runs even after one fails.** A gate that stops at the first problem turns one broken
  commit into several round trips.
- **A step passes or fails on its exit code alone.** Nothing matches on the text a tool prints. It
  is less strict than it could be and deliberately so — matching on output is brittle in a less
  obvious way — but it means a tool that fails while exiting 0 is a hole. If you add such a step,
  say so in its comment.
- **The reason a step exists lives in its comment.** A step with no comment is a step nobody dares
  remove.
- **The why of an item lives in its comment; its history, in the commit.** A comment describing how
  the code was before a change belongs in the message of that change. Where there is no commit
  behind it there is no history to keep, so delete it. `tools/lib/hooks.mjs` is the worked example:
  what it measures is in its header, and what it used to do is in the commit that changed it.

## Adding a chip, or a step that depends on the chip

The chip is a Cargo feature (`[features]` in `Cargo.toml`), so a step that compiles the firmware has
to compile it once per chip or it checks the default one and calls that green. The three `cargo`
steps do this by being `forEachChip(...)` steps, which expand to one command per entry in
`tools/lib/chip.mjs`. Two things to know before writing a fourth:

- Chip arguments go **before** a bare `--` on a `cargo clippy` line. Everything after it is the
  compiler's, and `--no-default-features` there is `error: Unrecognized option` from clippy-driver.
- The chip and its target triple are **two separate things** and Cargo will not connect them. Build
  both with `chipArgs(chip)` rather than spelling them out; `tools/gate.test.mjs` fails a step that
  names a triple after a `--`, and one that builds a chip without both of its arguments.

`[build] target` in `.cargo/config.toml` and `default` in `Cargo.toml` are the two places the
default chip is restated outside that table, and nothing in Cargo compares them. The gate's `chips`
step is what does, which is why it runs first: it is the only step that can report "this repository
is set up for a chip it has no features for". Change `target` in `.cargo/config.toml` and `default`
in `Cargo.toml` together, and add the chip to `tools/lib/chip.mjs` in the same commit.

## Bumping the toolchain

`rust-toolchain.toml` pins a dated nightly, because `-Z build-std` and `-Z stack-protector=all` in
`.cargo/config.toml` are refused by stable Cargo. Nightly moves every six weeks, so expect this:

```sh
rustup toolchain install nightly-<date>
```

Update the date in `rust-toolchain.toml` in a commit of its own, then run the full gate on a clean
`target/`. A nightly bump invalidates every host artifact — the proc macros are rebuilt — and a
stale one can fail to link rather than fail loudly, so `cargo clean` first if anything looks odd.
`renovate.json` deliberately excludes `rust-toolchain` from `enabledManagers` so nightly pins stay
manual.

## Dependency policy

Ask before adding any dependency (Cargo crate or npm package). When one is agreed:

- **Pin Node tooling exactly** in `package.json` (no ranges). `package-lock.json` plus exact pins is
  a version two people can reproduce, and `.npmrc` disables lifecycle scripts
  (`ignore-scripts=true`).
- **Prefer a version published at least 7 days ago** so a bad release has had time to be noticed.
  `renovate.json` encodes the same 7-day minimum release age across `cargo`, `npm`,
  `github-actions`, and `nvm`. It merges automatically only patch updates, minor updates on
  `>=1.0.0` dependencies, and `npm` lockfile maintenance once CI passes; `cargo` updates (including
  `Cargo.lock` maintenance) are grouped and require manual review and hardware verification.
- **Keep `tools/` dependency-free.** A tool guarding the project's dependency policy must not be the
  first thing to bend it; everything under `tools/` uses Node built-ins only.

## Re-running esp-generate

The generator owns `Cargo.toml`, `rust-toolchain.toml`, `.cargo/config.toml`, `build.rs`, `src/`,
`wokwi.toml`, `diagram.json`, `.vscode/` and `.github/workflows/`, and it will overwrite them. Eight
things have been added to those files by hand, and nothing the generator does will tell you they
were gone:

1. the `[lints]` blocks in `Cargo.toml` — removing these does not fail the gate, it makes the gate
   quieter while checking less (see below)
2. the `[workspace]` block in `Cargo.toml` and the path dependency on `crates/poc-domain` — removing
   these fails loudly, at the build step, with `error[E0432]: unresolved import poc_domain`
3. the exact channel, and `rustfmt`, `clippy` and `rust-src`, in `rust-toolchain.toml`
4. a crate-level `//!` doc comment in `build.rs`, `src/lib.rs` and `src/bin/main.rs`
5. the formatter settings in `.vscode/settings.json` and the extension list in
   `.vscode/extensions.json`
6. prettier's reformatting of `.vscode/*.json`, which the generator writes with trailing commas
7. the `[features]` block in `Cargo.toml`, and the chip's features taken off each dependency's own
   `features` list — see below
8. the second chip's `runner` table in `.cargo/config.toml`, the second target in
   `rust-toolchain.toml`, and `wokwi.c6.toml` / `diagram.c6.json`, which the generator has no
   opinion about because it only ever emits one chip

**Delete `.github/workflows/rust_ci.yml` if it comes back.** The `-o ci` flag makes the generator
recreate it, and it builds on `stable` — which cannot build this project, because `-Z build-std` and
`-Z stack-protector=all` in `.cargo/config.toml` are refused by stable Cargo. The regenerated
workflow fails next to a passing `ci.yml` instead of replacing it, and the failure says nothing
about your change.

**Check `git diff Cargo.toml` after generating.** Two of the items on the list are there. The
`[lints]` blocks are the one that can go missing without anything turning red: with them removed,
`cargo clippy -- -D warnings` is silent, because there are no lints left to warn. Pedantic clippy
and `missing_docs` would stop being checked on the firmware and on everything added later, and no
run would mention it. A green gate that is checking less is worse than a red one, because it is
believed. The `[features]` block goes the other way and is loud, at the build step, with a message
about a chip's features rather than about a manifest — the generator puts one chip inline on each
dependency and the other chip stops existing.

**Regenerating for a chip you already support is the wrong way to reach it.** esp-generate writes
one chip's features inline and one chip's reserved pins, so regenerating to move between two chips
this repository already builds means taking two things away as well as one thing back. Change
`[features]` and the `#[cfg]`'d block in `src/bin/main.rs` by hand; the gate builds every chip, so
it will say if one of them no longer compiles.

Run `npm run check` after generating and put back whatever it reports. The numbered list above is
what to check.

Everything else is _not_ overwritten by the generator — including `tools/`, `package.json` and the
rest of the Node tooling, `.gitattributes`, `.editorconfig`, `.prettierrc.json`, `rustfmt.toml`,
`commitlint.config.mjs`, `cspell.jsonc`, `project-words.txt`, `.githooks/`, `.agents/`, `.claude/`,
`.opencode/`, `docs/`, and `AGENTS.md`.

## Firmware and build rules

Technical measurements and rationale live in [docs/esp32-notes.md](docs/esp32-notes.md). Follow
these constraints when editing firmware or configuration:

- **Bare-metal and `esp-hal`:** avoid `std` (`#![no_std]`/`#![no_main]`); prefer the stable
  `esp-hal` surface over new `unstable` APIs; keep `esp-radio` pinned with `opt-level = 3` in both
  profiles.
- **TLS and entropy:** keep `mbedtls-rs` within its prebuilt feature set (do not enable features
  that require a C/RISC-V cross-compiler); keep `TrngSource::new` off until Wi-Fi is up.
- **HTTPS exchange:** keep `edge-http`'s `Connection` (do not reinstate a hand-written TCP read
  loop), read the full reply before closing, and close on every exit path.
- **Build-time configuration:** add tracked defaults to `.cargo/esp-config.toml` (not hard-coded
  constants), and keep Wi-Fi credentials and local overrides in untracked `.cargo/local.toml` only.
- **Host testability:** keep hardware-independent testable logic in `crates/poc-domain` and
  hardware-dependent code in `src/`; do not simplify `test-firmware` into a plain `cargo test`;
  update `.vscode/settings.json` whenever `[build] target` in `.cargo/config.toml` changes.

## Formatting ownership

Each concern has one owner so two tools never disagree on the same file:

- **`.rs`:** `rustfmt` owns layout and `clippy` owns linting. Lints live in `[lints]` in
  `Cargo.toml` (warn locally, `-D warnings` in the gate); every public item needs a doc comment. To
  permit a lint, add it to `[lints]` in `Cargo.toml` with a reason — never suppress it at the use
  site, because `esp-generate` overwrites source files.
- **Markdown:** Prettier owns formatting, line width (`MD013` off), and tables (`MD060` off);
  markdownlint owns structure and semantics.
- **Other tracked files:** `editorconfig-checker` covers TOML and dotfiles (with `IndentSize`
  disabled and `certs/.*\.der$` excluded in `.editorconfig-checker.json`).
- **Line endings:** `.gitattributes` decides line endings. Set `core.safecrlf=true` locally; `fix`
  assumes it.
- **Spelling:** `cspell` enforces American English across every tracked file; change British
  spellings instead of adding them to `project-words.txt`. Add a word there only if it is a real
  domain term and no dictionary in `cspell.jsonc` covers the domain.

## How a change reaches `main`

**Nothing reaches `main` except a pull request, and no pull request merges without both workflows
green.** This is a ruleset rather than a convention: `main` carries one called
`default branch ruleset`, and it is what makes the gate's answer binding instead of advisory. It
requires

- **A pull request.** A direct push to `main` is refused, and so is one that rewrites history: the
  ruleset refuses force-pushes and refuses deletion of the branch.
- **`Quality gate` and `Conventional Commits` both passing.** Those are the two job names in
  `.github/workflows/`, and both are required because they answer different questions — the first
  whether the code is right, the second whether the commit says what the code is. Requiring only the
  first would merge commits this repository's own rules never made committable. **`main` must also
  be up to date**, so GitHub re-runs both after every push to the branch rather than merging against
  a result from an earlier commit.
- **A merge commit.** Squash and rebase are both disabled, in the repository's merge settings and in
  the ruleset, so the commits on a branch land on `main` one by one and the history reads as the
  steps it was made of.

**There is no bypass, including for the owner.** That is a choice rather than a default: an escape
hatch is available exactly when it is most convenient to reach for, and a history that sometimes
skips the gate is a history nobody can read as evidence of anything. The cost is that a broken gate
blocks even the fix for the broken gate until it is green, which is the right trade for a repository
whose only claim is that its history was checked. A pushed branch is not landed until a pull request
merges, and that merge is the maintainer's — offer it and report workflow results rather than
merging automatically.

To change any of it, it is the repository's ruleset settings page — [the rules][rulesets]. The link
is relative, so renaming or transferring the repository does not leave a stale address in this file.
Nothing in `npm run check` reads any of it: a repository setting GitHub enforces is not a file in
the tree, so it cannot be a step in the gate, and a step that fetched it would fail for a reason
that has nothing to do with the code.

[rulesets]: ../../settings/rules

## Commits and pull requests

- **Conventional Commits**, enforced twice: by the `commit-msg` hook before the commit exists, and
  by commitlint over the commit range in `.github/workflows/commitlint.yml`. `fix: ...`,
  `feat: ...`, `docs: ...`, `chore: ...`.
- **No ASCII control characters in commit messages.** `commitlint.config.mjs` declares a
  `no-control-chars` rule that rejects any byte below `0x20` other than LF and CR, plus DEL
  (`0x7f`). The rule catches PowerShell double-quoted backtick escapes, which turn `` `t ``,
  `` `f ``, `` `v ``, `` `e ``, and similar sequences into literal control bytes instead of the
  characters that were typed.
- **The closing keyword goes in the pull request body, never in a commit message.** Only the body
  shows the link before the merge, a wrong number is an edit rather than a history rewrite, and no
  single commit is "the" one closing work that took several.
- **A commit should leave the gate green, and a pull request cannot merge without it.** What
  enforces that is not a convention — see [How a change reaches `main`](#how-a-change-reaches-main).
- **_Verified_ means what was observed, not that the gate passed.** The gate cannot see the firmware
  run — [why is in the README](README.md#a-green-gate-does-not-mean-the-firmware-works) — so a
  change that touches what the firmware does says what the board or the simulator showed. "Builds"
  is not verification, and neither is a green summary line.

## Pull requests and reviews

Fill every section of `.github/pull_request_template.md`; write `None.` rather than deleting a
section, because a missing section reads as an oversight and costs the reviewer a question. Any
GitHub review or review reply published by an agent begins with `_Review by: <tool> (<model>)_` on
its first line so human reviewers can tell which tool and model authored each pass.

In Windows PowerShell, double-quoted strings expand backticks into escape sequences. Pass multiline
commit messages, pull request bodies, and JSON payloads through UTF-8 files (`git commit -F <file>`,
`gh ... --body-file <file>`, `gh api --input <file.json>`) or single-quoted here-strings
(`@' ... '@`) so no control bytes or swallowed characters reach the repository.

## The hooks

`pre-commit` rejects in-progress merge commits outside `main` and runs the gate. `pre-merge-commit`
refuses merge commits outside `main` so working branches stay linear by rebasing (backed up for pull
requests by `.github/workflows/linear-history.yml`). `commit-msg` checks the message with commitlint
and stamps which agent session produced the commit. All three live in `.githooks/`.

**They only run if they were installed, and a session is what installs them.** Three `SessionStart`
arrangements run `git config --local core.hooksPath .githooks` when an agent session opens:
`.claude/settings.json` (Claude Code), `.agents/hooks.json` (Antigravity), and
`.opencode/plugins/install-git-hooks.js` (OpenCode). A commit made from a plain terminal in a clone
where no session has opened runs no hooks at all, and nothing says so — the commit simply succeeds.
That is deliberate: CI runs the same gate on every push and pull request, so the boundary that
actually holds is there, and the hooks are in front of it. Check yours with
`git config core.hooksPath`.

**The pre-commit hook runs the whole gate, which makes a commit the slowest thing in this
repository, and that is the price of learning about a broken commit before it exists rather than
after.** `build-std` in `.cargo/config.toml` rebuilds `core` for the target, so the gate compiles
the firmware for two chips in two profiles, and a commit is measured in minutes. Two things keep
that short: `npm run fix` first, which is what brings a commit near a minute rather than three, and
committing less often.

**The pre-commit hook checks your working tree, not what you staged.** With unstaged changes
present, or after `git add -p`, it verifies files that are not the ones being committed, so a commit
can pass and still be broken. Stashing to close that gap risks losing work if the hook is
interrupted, which is the worse failure. If you stage selectively, run `npm run check` on a clean
tree before trusting it.

**`git commit --no-verify` is never used.** A bypassed gate is worse than no gate, because the log
then claims a green history that was never checked, and on a gate this slow the temptation is the
real cost. When the hook fails, fix the cause or stop and report.

**A hook Git will not run is the failure this repository is best placed to hide.** Git skips a hook
that is not executable in the index, or that names no interpreter, and says nothing when it does.
Windows produces that routinely: `git add` records `100644`, because there is no executable bit to
read off the filesystem, while the working-tree copy still looks executable — so `ls` and Git
disagree and only Git is the one that matters. The gate's `git-state` step asks Git rather than the
filesystem, so this is a red step rather than a mystery, and `npm run fix` repairs the mode using
`git update-index --cacheinfo` (plus `chmod 0o755`) rather than `--chmod=+x`, so edited hook
contents are never staged unasked.

### OpenCode plugins

`.opencode/plugins/` holds `install-git-hooks.js` and `session-trailer.js`, which nothing in the
gate executes:

- Each plugin exports a default `{ id, setup }` object with no external bare imports (local plugin
  bare imports resolve from this project's `node_modules`).
- Startup log lines reach the TUI rather than `opencode.log`; inspect `opencode.log` for the
  loader's own `loading plugin` / `failed to load plugin` entries when diagnosing load failures.
- Checking out or rebasing these files unloads plugins until OpenCode reloads them.

### The session trailer

A commit made from an agent session can carry session trailers, and each key is a different handle
on a conversation rather than the same one twice.

- **`Claude-Resume`** holds a Claude Code session's local id. Reopen the conversation with
  `claude --resume <id>`. The `commit-msg` hook writes it from `CLAUDE_CODE_SESSION_ID`.
- **`Claude-Session`** holds a URL that opens a Claude Code session in a browser. Claude Code writes
  it itself when Remote Control is enabled, which is a setting outside this repository — so it is
  present sometimes and absent otherwise.
- **`OpenCode-Session`** holds an OpenCode session's id, stamped by the same hook from the value
  `.opencode/plugins/session-trailer.js` injects as `ESP_POC_SESSION_ID`.
- **`Antigravity-Conversation`** holds an Antigravity conversation's UUID, stamped by the same hook
  from `ANTIGRAVITY_CONVERSATION_ID`.

**They are separate keys on purpose because no client's id resumes another**, and one key whose
shape depends on the client would make a commit's provenance unreadable after the fact. List them
with:

```sh
git log --format='%h %(trailers:key=Claude-Resume,valueonly)'
```

It is a convenience, not a record. Transcripts live outside the repository and do not survive a new
machine, so the reasoning that matters belongs in the commit body or in the pull request. **If a
commit body only makes sense with the transcript open, the body is wrong.**

## Documentation

- **Every module carries a design note**: why it is the way it is, what was considered and rejected,
  what would break if it changed. In Rust that is the `//!` comment; in `tools/` it is the
  `Design notes` section of the module header. Reasoning behind code belongs there rather than in a
  chat transcript or a comment three lines down.
- **Write down what was measured, and re-measure it.** Several claims in this repository's own
  configuration — that `cargo test` cannot work, that `--all-targets` breaks, that a batch file
  needs CRLF — are in comments because they were checked. If a number or a claim in a comment moves,
  update it in the same commit, and prefer a sentence about the mechanism over a number that will
  not hold.
