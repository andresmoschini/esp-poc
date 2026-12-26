<!-- markdownlint-configure-file { "MD041": false } -->
<!-- A pull request body is not a document: its title is the pull request's, and a top-level heading
     here renders oversized on GitHub. Every other rule still applies. -->

<!--
  Before opening: `npm run verify` (runs `fix`, then `check`). A red gate costs a rewrite; `fix` is
  cheap.

  Every section stays. A section with nothing to say says "None." — a missing section reads as an
  oversight and costs the reviewer a question, where "None." is an answer.
  Strip these HTML comments before submitting so future readers do not pay for them.
-->

## What changes

<!-- One or two lines on what is different after this merges (in behavior a person can see) and
     what forced it (a bug report, a decision that had to be made, or a dependency change). For
     firmware, name which peripheral or runtime behavior is exercised. -->

## The decision

<!-- The specification this serves, or the design decision and trade-offs for a one-stage change
     without a spec. Say "None." only when no decision beyond the obvious fix was made. -->

## Commit map

<!-- Each commit, marked preparatory (refactor, no behavior change) or behavior. A single behavior
     commit is expected when no refactor is needed. -->

## What proves it

<!-- Which test or contract check supports each rule or behavior change. A behavior commit with no
     test is the gap this section exists to expose. -->

## Verified

<!-- What was run, and what was observed — not what is expected to happen. Say whether the full
     gate (`npm run check` / `npm run verify`) was green and, if the change touches the firmware,
     whether it was flashed to a device and what the serial monitor showed ("builds" is not
     verification). For a new guardrail or gate step, include the run where it was made to fail on
     purpose and the run where it was restored. -->

## Blast radius

<!-- What breaks for someone who pulls this: a dependency that moved, a generator parameter that
     changed, a toolchain pin that had to be bumped. "Nothing; it is additive." is worth stating
     rather than leaving to be inferred.

     Say it explicitly when this touches a file esp-generate owns — Cargo.toml, rust-toolchain.toml,
     .cargo/config.toml, build.rs, src/, wokwi.toml, diagram.json, .vscode/, .github/workflows/ —
     because re-running the generator will overwrite those. CONTRIBUTING.md lists what to put
     back. -->

## Worth a reviewer's attention

<!-- Risks, non-obvious trade-offs, operational follow-ups (for example, external app permissions),
     or specific files that deserve a closer look. Say "None." if there is nothing to flag. -->
