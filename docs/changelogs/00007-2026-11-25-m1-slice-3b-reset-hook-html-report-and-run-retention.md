# Changelog 00007: M1 slice 3b: reset hook, HTML report and run retention

- **Date:** 2026-11-25
- **Plan:** 00005
- **Analysis:** 00006
- **Type:** feature

## Summary

A flow that changes data can now be run again and again, and is recorded from the same starting state
it is replayed from, through a `reset_command` in the config. Every run writes a static HTML report a
person can open and share, and old runs are cleaned up. This completes the run path of M1 (slices 1
to 3).

## Changes

### MCP & packages (`packages/*`)

1. `packages/core`:
   - Config: `reset_command` (a shell string, config only) and `run.keep_runs` (default 20, 1 to 200),
     both in the strict schema.
   - Classifier: a failed reset is `env`, whether the runner's own (`resetError`, nothing was run) or
     the fixture's before a retry or repetition (`Refraction reset command failed`), and it beats
     other rules. `RunRecord` gains an optional `reset` result.
2. `packages/runner`:
   - `runReset()`: runs the command with the user's shell from the project folder, in its own process
     group, stops it (and its children) after 2 minutes, keeps the last 8 KB of output, and returns
     the exit code, whether it timed out and the output tail. `describeResetFailure()` for messages.
   - `runFlows` runs it after the pre-flight and before Playwright; a failure stops the run.
   - `renderReport()` and `writeReport()`: one static `report.html` per run, with no script and no
     network, a Content-Security-Policy meta tag, every piece of text escaped, a card per flow (class,
     reason, failing step, expected and received, plain-language steps with what each expects, guardrail
     notes, console errors, failed requests, the trace command), and JPEG screenshots embedded only for
     flows that did not pass, the failing step's first, under an 8 MB cap that is stated in the file.
     A screenshot path from an evidence file is never read outside the run folder.
   - `pruneRuns()`: keeps the newest `keep_runs`, deletes only real folders under
     `.refraction/runs/` whose name is a run id and that contain a `run.json`, never the current run.
3. `packages/support` and `packages/codegen`: the fixture runs the reset before every retry and every
   repetition after the first (`testInfo.retry`, `repeatEachIndex`); the support file bakes the
   command in as a JSON string literal and now imports `node:child_process` as well. The generated
   source was rebuilt.
4. `packages/mcp`:
   - `refraction_run` writes the report, prunes old runs and returns `report`, `reset` and
     `pruned_runs`; `refraction_record_finish` returns the report path.
   - New `refraction_reset` (runs the configured command now; says so when there is none) and
     `refraction_report` (path and `file://` link of the latest or a given run; never opens a
     browser): 15 tools in total.
   - `refraction_record_start` resets before opening the browser for a normal flow; a failed reset is
     a tool error and no browser starts.
5. `examples/destructive-app`: a `/counter` page ("Items: N") whose result depends on earlier data,
   with `POST /api/counter/reset` that the ledger counts.

### Docs / Infra

1. `docs/DECISIONS.md`: ADR-0027 (the reset command, the static report, run retention).
2. `docs/ARCHITECTURE.md`: §2.2 `refraction_reset` (no `persona?`) and `refraction_report`; §2.5 reset,
   report and retention; §3.1 `reset_command` and `run.keep_runs`; status line.
3. `docs/PROJECT_PLAN.md`: M1 status. `README.md`: "Resetting data and the report" and the tools table.

## Verification

Run on macOS, Node 24.22.3, pnpm 12.21.0, on 2026-11-25:

1. Build: `pnpm test` builds the MCP bundle first; `node scripts/build.mjs --check` in
   `packages/support` — up to date
2. Lint/typecheck: `pnpm exec biome check .` — pass (114 files); `pnpm typecheck` — pass in all 8
   packages
3. Tests: `pnpm test` — **350 passed, 0 failed** in 23 files (306 before this slice). New:
   - `core`: config defaults, bounds and strictness; both reset rules in the classifier, and that a
     failed reset beats a guardrail decision.
   - `runner/test/reset-prune.test.ts`: success, non-zero exit, a missing command, the working
     folder, the output cap, a hung command being stopped **together with the process it started**
     (a file it would have written two seconds later never appears), the failure message; the
     pruner keeps the newest N and the current run, ignores `adhoc`, look-alike names, plain files,
     folders without `run.json` and a **symlink that looks like a run**, and keeps at least one.
   - `runner/test/html-report.test.ts`: a `<script>` and an `onerror` payload placed in the flow name,
     persona, reason, failing step, expected, received, guardrail, notes, trace path, console,
     failed request, project name, base URL, pre-flight error and reset output never become markup;
     the CSP tag; no script, link or iframe; counts and ordering; steps and their expectations, steps
     not reached; screenshots only for flows that did not pass, the failing step first, the cap and
     the omitted count; the writer, including a tampered evidence file that points outside the run
     folder.
   - `codegen`: the reset command written into the support file, and a hostile command (quotes,
     backticks, template placeholders, backslashes, a newline) reading back as exactly the command.
   - `destructive-app`: the counter and its reset.
   - `mcp/test/reset-e2e.test.ts`, through the built server: recording resets first and the replay
     resets again (so the flow becomes active); `repeat_each: 3` passes 3 of 3 with **exactly 3
     resets** (one before the run, one before each repetition after the first); a flaky flow's retry
     is reset (2); a **control without the command** fails from the second repetition; a failing reset
     makes every flow `env` with the command's output and exit code, without Playwright, and recording
     refuses to start; `refraction_reset` with a command, a failing one and none; the report exists,
     has the class, expected and received, a screenshot and no script, and `refraction_report` returns
     it and rewrites a deleted one; with `keep_runs: 2`, three runs leave two folders while `adhoc`
     and a look-alike folder survive.

## Breaking changes / migration

- The support file now imports `node:child_process`; it is regenerated before the next run.
- `refraction_run` results gain `report`, `reset` and `pruned_runs`; the config accepts
  `reset_command` and `run.keep_runs`. Unknown keys are still rejected.

## Follow-ups

- **Slice 4:** `init`, `check_env`, `explore`, the agent rule and MCP prompts, and smoothing the login
  flow approval. **Slice 5:** validation on three sample apps and the timed install.
- A reset that hangs for the full 2 minutes is covered by a unit test with a short timeout, not by an
  end-to-end test. Windows (`taskkill`) is untested. The fixture's `spawnSync` timeout stops the shell
  but not necessarily its children.
- The report shows flow names and steps as they are when it is (re)written, so an old report
  regenerated later reflects later edits.
- The run path (slices 3a and 3b) is the largest part of M1: 350 tests, about 105 seconds on this
  machine, most of it real browsers in the end-to-end files.
- Everything is committed on branch `m1-mcp-core` up to slice 3a; this slice is not committed yet.
