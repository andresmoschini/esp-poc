# Phase 3 — Stacked PR Review-Fixes & Final Re-stack

Use this phase to resolve review feedback across an open PR stack cleanly, without mid-loop rebase
thrash and with independent verification on every touched PR.

## Step 1 — Inventory & `OLD_SHA` Snapshot (Before Any Edits)

Run in coordinator (read-only):

```sh
git status -s          # Must be clean
git fetch --all --prune
gh pr list --state open --json number,title,headRefName,baseRefName,url
```

1. Order the stack **bottom-up** from the PR targeting `main` (`branch_0`) up to the tip
   (`branch_N`).
2. Record `OLD_SHA = git rev-parse <branch>` for `main` and **every** stack branch before making any
   commit. Keep this snapshot table — Step 3 needs it for safe `git rebase --onto`.
3. For each open PR, fetch unresolved review threads and general comments (parallel read-only audit
   subagents may be used here, capped at **3–5 simultaneous subagents**):
   - GraphQL query on `repository.pullRequest(number: N).reviewThreads`: collect `id`, `isResolved`,
     `path`, `line`, and `comments.nodes { author { login } body }`.
   - General comments/reviews: `gh pr view <N> --json comments,reviews`.
4. Mark PRs with zero actionable unresolved feedback as **skipped in Step 2** (they will still be
   re-stacked in Step 3 if any lower branch changes).

## Step 2 — Bottom-Up Per-PR Loop (No Intermediate Rebase)

For each PR with actionable feedback, going bottom-up from `branch_0` to `branch_N`, dispatch **two
fresh, distinct subagents in sequence** using your harness's subagent mechanism. Never run two write
subagents in parallel.

**Attribution rule for GitHub reviews and replies:** every review or review comment published on
GitHub via `gh` **must** begin with the header:

```markdown
_Review by: <tool> (<model>)_
```

In PowerShell, write JSON payloads containing Markdown or backticks to a UTF-8 file and send them
with `gh api ... --input <file.json>` to avoid escape corruption.

### Subagent A — Implementer

- **Model tier:** use the **fast/light** tier for docs/copy/mechanical tweaks and the **strong**
  tier for architecture, state, async, toolchain, or migrated tests. Auto-escalate fast → strong
  after **2 consecutive gate failures** or ambiguity.
- Rules:
  1. `git checkout <branch>` — **do NOT rebase** onto lower branches in this step.
  2. Evaluate every unresolved thread against the spec, `AGENTS.md`, and code:
     - **Valid fix:** make **one small atomic commit per distinct fix** + tests, running
       `npm run verify` (or the repo's equivalent `verify` verb) and confirming `npm run check` is
       green before committing.
     - **Declined** (out of scope, contradicts spec, false positive, unnecessary complexity, or
       already fixed in a later PR): do not make forced changes; draft a clear, respectful technical
       rationale.
  3. Push with normal `git push origin <branch>` (no force push in Step 2).
  4. Reply to **every** handled thread via `gh` starting with `_Review by: <tool> (<model>)_`
     (citing the short commit SHA when fixed, or the technical rationale when declined) and resolve
     it via GraphQL:
     `gh api graphql -f query='mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread { isResolved } } }' -f id=<threadId>`.
  5. Return a **<=10-line handoff** containing: `status` (branch, PR#, old/new `HEAD`, fixed vs.
     declined/resolved counts), `tier/model`, `attempts`, `gate`, `files`, and `blockers`.

### Subagent B — Independent Reviewer

- Always a **fresh, separate subagent** (never the implementer). Use the **strong** tier by default;
  fast/light tier only for trivial docs-only PRs.
- Inspect `git log <OLD_SHA>..HEAD`, `git diff <OLD_SHA>..HEAD`, and **all** threads on the PR (both
  newly resolved and any still open).
- Audit 5 mandatory checks:
  1. No actionable thread was left unanswered or unresolved.
  2. Every fix solves the root cause cleanly with no regressions or missed edge cases.
  3. Commits are atomic and unmixed.
  4. Every declined comment has a solid, non-lazy technical justification.
  5. `npm run check` (the repository's full quality gate) passes cleanly.
- If anything is missed, fix it in separate small commits, run `npm run verify`,
  `git push origin <branch>`, and publish thread replies/reviews via `gh` starting with
  `_Review by: <tool> (<model>)_`.
- Return a **<=10-line handoff** with `status` (approved clean vs. closing commits added),
  `tier/model`, `attempts`, `gate`, `files`, and `blockers`.

_(Single-agent fallback: explicitly run a separate verification pass re-reading
`git log <OLD_SHA>..HEAD`, `git diff <OLD_SHA>..HEAD`, and all GitHub threads before moving to the
next PR.)_

## Step 3 — Final Bottom-Up Re-stack

Only after **every** PR with feedback finishes Step 2:

- `branch_0` (based on `main`) needs no rebase unless `main` moved.
- Delegate bottom-up for `i = 1..N` to a fresh **strong-tier** subagent (one subagent per branch if
  conflicts are non-trivial):
  1. `git checkout <branch_i>`
  2. `git rebase --onto <branch_{i-1}> <OLD_SHA_of_branch_{i-1}> <branch_i>`
  3. Resolve any conflicts preserving both consolidated lower-branch fixes and `<branch_i>`'s
     changes/fixes.
  4. Run `npm run verify` (and confirm `npm run check` is green) before advancing.
  5. `git push --force-with-lease origin <branch_i>`
- Finish with `git log --oneline --decorate --graph -n 30` to verify linear genealogy and confirm
  each PR diff is clean against its base branch.

## Step 4 — Closing Report

Output:

1. Summary table:
   `| PR | Branch | Base | Impl + Review Commits | Fixed / Declined (Resolved) | Rebase & Gate |`
2. One-line-per-item list of **declined** comments so the maintainer can spot-check them quickly.
3. Confirmation that no PR was merged, no deploy ran, and no `--no-verify` was used.
