# esp-poc — instructions for agents

Follow the rules below in every session. Rules live only in `AGENTS.md` and `CONTRIBUTING.md` (if
they disagree, flag it in the first paragraph and ask; `CONTRIBUTING.md` governs meanwhile). Docs
and skills hold technical reference and procedures, not rules — read them when your task touches
their area:

| When working on                                                          | Read                                    |
| ------------------------------------------------------------------------ | --------------------------------------- |
| Gate steps, `tools/`, formatters, dependencies, `esp-generate`, or hooks | `CONTRIBUTING.md`                       |
| ESP32/RISC-V chips, heap budgets, TLS/HTTP runtime, and test boundaries  | `docs/esp32-notes.md`                   |
| Flashing a board and what the gate cannot verify about the radio         | `README.md`                             |
| Multi-PR feature blocks (plan, execute, review)                          | `.agents/skills/stacked-block/SKILL.md` |
| Pull request body                                                        | `.github/pull_request_template.md`      |

## Gate and verification

- `npm run check` (`tools/gate.mjs`) is the single definition of green (pre-commit, CI, terminal).
  Never add a check outside it, and never commit with `--no-verify`.
- After changing dependencies or `package-lock.json`, run `npm run setup`.
- Iterate with focused runs: `node tools/gate.mjs check <step...>` (subset in canonical order, never
  a substitute for the full gate), `cargo build`, `cargo clippy`, `cargo doc --no-deps`,
  `node --test "tools/**/*.test.mjs"`.
- At commit and PR boundaries, run `npm run verify` (runs `fix`, then `check`); CI and `pre-commit`
  run pure `npm run check`. Report what actually ran: "the gate is green" applies only to a full
  `npm run check` or passing `npm run verify`.
- Ask before adding any dependency (see `CONTRIBUTING.md` for pinning and release-age rules).

## Domain invariants

- **`esp-generate`-owned files:** regenerating overwrites `Cargo.toml`, `rust-toolchain.toml`,
  `.cargo/config.toml`, `build.rs`, `src/`, `wokwi.toml`, `diagram.json`, `.vscode/`, and
  `.github/workflows/`. Read `CONTRIBUTING.md` before regenerating, and never suppress lints at use
  sites inside generated files.
- **Two chips, bare-metal:** `#![no_std]`/`#![no_main]` with `alloc` targeting `esp32c3` (default)
  and `esp32c6`. Never run `--all-features`; keep `mbedtls-rs` prebuilt, keep `TrngSource::new` off
  until Wi-Fi is up, and keep credentials in untracked `.cargo/local.toml` only.
- **American English only:** `cspell` enforces `en` across every tracked file; fix British spellings
  instead of adding them to `project-words.txt`.

## Session hygiene

- **Read the part, not the file.** Use line ranges or grep with context; name files instead of
  copying config values into prose.
- **Delegate cross-file discovery** to a read-only research subagent when available.
- **Scope git output.** Prefer `git status -s`, `git diff --stat`, and path-scoped diffs over
  unbounded `git diff` or `git log -p`.
- **Do not poll background tasks.** Stop tool calls and wait for the completion notification.
- **Flag disagreements first.** If code and a doc disagree, say so in the first paragraph and ask
  which one is right rather than reconciling silently.
- **Measure before claiming.** Verify facts by reading code or running commands before stating them.
- **Keep sessions scoped.** One session, one unit of work.
- **Never merge pull requests automatically.** Report the pushed branch and check results, and leave
  merging to the maintainer.

## Commits and stacks

- **Change flow:** default to one stage (`NNN-slug`, `Closes #NNN`) for _Two-Way Doors_ (reversible
  fixes, refactors, incremental features). Use two stages (`NNN-slug-deciding` with `Refs #NNN` →
  `NNN-slug-building` with `Closes #NNN`) only for _One-Way Doors_, and `stacked-block` for planned
  multi-PR blocks.
- **Atomic commits:** Conventional Commits, one unit per commit, each passing `npm run check`.
  Follow Kent Beck's order: preparatory refactors separate from behavior + tests; split any subject
  that needs "and".
- **Plan before coding:** map commits upfront so the PR's Commit map exposes missing tests early.
- **Linear history and stacks:** on working branches, never `git merge` or plain `git pull`; rebase
  instead (`git rebase --update-refs` or `git rebase --onto main <old-base> <branch>`, pushing
  rewritten branches with `git push --force-with-lease`).
