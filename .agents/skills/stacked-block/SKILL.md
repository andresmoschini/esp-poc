---
name: stacked-block
description: >-
  Plan, interview, execute unattended, resume, and resolve PR reviews for multi-PR feature blocks
  using an external drafts dossier, atomic Kent Beck commits, sequential subagent delegation, and
  linear stacked branches. Use whenever the user asks to work in a stacked block ("trabajo en
  bloque", "ola", "wave"), create a block dossier and draft specs, run or continue an unattended PR
  stack, or resolve review feedback across an open PR stack.
---

# Stacked Block Workflow

> **Source copy:** Synced from `monospace-studio` commit `c3a92a0` (`main`). `monospace-studio` owns
> the canonical version of this skill; update this SHA when syncing changes from upstream. Adapted
> here to `esp-poc`'s native gate commands and Rust-focused checks.

Run multi-feature increments as clean, bisectable PR stacks with an external planning dossier
(`<drafts-root>/YYYY-MM-DD-<project>-<wave-slug>/`). This skill supports **any** kind of feature
block (new capabilities, UX improvements, architecture refactors, parity waves, or bug-fix waves),
not only migrations.

## Choose the Active Mode

Read **only** the reference file for the phase you are running:

| User intent                                                                                        | Mode                   | Reference to read                                                            |
| -------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------- |
| Plan a new feature block, research codebase, run decision interview, write dossier and draft specs | **Plan & Interview**   | [references/01-plan-and-interview.md](./references/01-plan-and-interview.md) |
| Execute a planned block unattended, or resume an interrupted stack from `04-plan-de-commits.md`    | **Execute / Continue** | [references/02-execute-stack.md](./references/02-execute-stack.md)           |
| Address PR review comments across an open stack and re-stack cleanly                               | **Review & Re-stack**  | [references/03-review-and-restack.md](./references/03-review-and-restack.md) |

When starting a brand-new block from scratch, **always finish Plan & Interview (including user
confirmation of open decisions)** before writing repo commits or opening PRs, unless the user
explicitly hands you an already-approved dossier and asks to execute directly.

## Non-Negotiable Guardrails (All Modes)

- **Never** merge PRs or branches, deploy, pass `--no-verify`, add dependencies without prior
  approval, edit `node_modules` or external repos, close issues manually, or invoke state-changing
  release tools unless explicitly authorized.
- **Keep the external dossier outside git.** Files in `<drafts-root>/.../` (especially
  `04-plan-de-commits.md`) must never be committed to any branch.
- **Respect the repo's language split.** Planning dossiers, interviews, and status reports use the
  maintainer's language; repository artifacts (code, specs, comments, commit messages, PR bodies)
  use the repository's required language (English).
- **Verify preconditions before mutating.** Confirm clean working tree, synced base branch, and
  required prior PRs/tooling before cutting branches. If a precondition is missing, stop and report.
- **One green definition.** Use `npm run verify` (or the repository's equivalent `verify` verb:
  `fix` then `check`) during local iteration and at every commit and PR boundary, while keeping
  `npm run check` (the full quality gate) as the single definition of green. Never call a focused
  test run "gate green"; report what actually ran.
- **Sequential single-writer, bounded parallel readers.** Run at most **one** write subagent at a
  time (`1` branch = `1` fresh subagent). Parallel fan-out is allowed only for read-only
  research/audit subagents, capped at **3–5 simultaneous subagents**.
- **Provider-agnostic model tiers and auto-escalation.** Use a **fast/light** tier for bounded
  exploration, verification, and mechanical branches, and a **strong** tier for design, complex
  implementation, and adjudication. Automatically escalate to a fresh strong-tier subagent after **2
  consecutive failures** of the full gate.
- **Compact handoff contract.** Every delegated subagent returns **<=10 lines** containing the
  minimum fields: `status`, `tier/model`, `attempts`, `gate`, `files`, and `blockers`.
- **Stop on spec/code conflicts.** If a spec contradicts existing code or a criterion cannot be
  satisfied, do not reconcile silently — stop at that point, document the conflict in the PR/issue
  or handoff, and report it.
- **Linear history only.** Never `git merge` or merge-based `git pull` on working branches. Rebase
  with `--update-refs` or `--onto`, and push rewritten branches with `git push --force-with-lease`.
  Never rewrite commits already merged into `main`.
- **Post-merge handoff.** Deploying, live production verification, and post-deploy release logging
  belong outside the unattended stack.

## Standard Dossier Layout

`<drafts-root>` is a directory outside the target repository (not every repository has a companion
drafts repo). If `<drafts-root>` is not already known from the session or maintainer instructions,
ask the maintainer before creating files.

```text
<drafts-root>/YYYY-MM-DD-<project>-<wave-slug>/
├── 00-contexto-y-hallazgos.md      # Verified repo findings, affected docs/tests, out of scope
├── 01-decisiones.md                # Closed decisions (D1..Dn: decision · reason · alternative) + stack table
├── 02-dudas-abiertas.md            # Open questions, risks, spec/test interactions, mitigations
├── 03-prompt-agente-desatendido.md # Self-contained execution (or post-merge resume) prompt
├── 04-plan-de-commits.md           # Living commit checklist (never committed to repo)
└── specs/
    └── NNNN-<slug>.md              # Optional repo-ready draft specs to copy verbatim on branch 0
```

Optional files added only when needed: `05-prompt-continuacion.md` (mid-stack resume) and
`prompt-review-n-fixes.md` (review pass).

## Canonical Stack Topology

1. **Branch 0 (`docs/specs-XXXX-YYYY`, base `main` or agreed base — only when the block writes new
   specs):** copies `specs/NNNN-*.md` in `status: draft` (only mechanical formatter fixes allowed).
   Opened as a PR, **not merged standalone**.
2. **Branches `1..N-1` (`feat/NNNN-<slug>` or `chore/...`, base = previous branch):** implements one
   slice per branch using Kent Beck commit order (`prep` → `beh` → `docs`). When serving a spec,
   cite every `NNNN-A<n>` in tests and flip `status: draft` → `status: implemented` in the final
   `docs` commit; do not amend existing historical specs as living documentation.
3. **Branch `N` (`docs/<wave>-catchup`, base = branch `N-1`):** syncs consolidated architecture,
   README, and plan docs when the block's decisions call for a catch-up branch.
