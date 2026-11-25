# Plan 00005: M1 slice 3b: reset hook, HTML report and run retention

- **Date:** 2026-11-25
- **Status:** Done
- **Approved:** 2026-11-25
- **Based on:** analysis 00006 (Reviewed). Refines ADR-0007, ADR-0024, ADR-0026. Slice 3b of 5 for M1.
- **Changelog:** 00007

## 1. Goal

A flow that changes data can be run again and again, and recorded from the same starting state it
will be replayed from. A run leaves one HTML file a person can open and share, and old runs are
cleaned up. Proven end to end on a page whose result depends on earlier data: with the reset the
flow passes in every repetition, without it the second repetition fails.

## 2. Scope

- **In:**
  - config `reset_command` and `run.keep_runs`
  - running the reset: once before a run, again before every retry and repetition after the first
    (in the generated fixture), and before `refraction_record_start` for normal flows
  - an `env` classification for a failed reset
  - the HTML report: written after every run, `refraction_report`
  - pruning old runs; the `refraction_reset` tool
  - docs: one ADR, ARCHITECTURE §2.2, §2.5, §3.1, README
- **Out (later):** healing (M2); `init`, `check_env`, `explore`, the agent rule, dev-server
  management (slice 4); portal sync of reports (M3); a different reset command per persona (not
  planned); opening the report in a browser (never).

## 3. Design

1. **Config.** `reset_command: <shell string>` at the root and `run.keep_runs` (default 20, 1 to 200).
   Both are in the strict schema, so a typo is an error. The command is executed with the user's
   shell from the project root, with the process environment (not `.env.refraction`). It comes from
   the config **only**, never from tool input (the same trust as an npm script).
2. **`runReset(command)`** (runner): spawns the command in its own process group, keeps the last 8 KB
   of stdout and stderr, kills the group after 2 minutes, and returns
   `{ ok, exitCode, timedOut, output, durationMs }`.
3. **Order in a run:** regenerate, **pre-flight**, then **reset**, then Playwright. (Analysis 00006
   said the reset comes "before the pre-flight"; the pre-flight goes first because a reset that
   talks to a dead app would fail with a less useful message than "the dev server is not
   reachable".) A failed reset stops the run: every flow is `env` with the command's output in the
   reason, and Playwright is not started.
4. **Retries and repetitions.** The support file bakes the command in, like the guardrails. Before a
   test whose `testInfo.retry` or `testInfo.repeatEachIndex` is above 0, the fixture runs it
   synchronously (`node:child_process` `spawnSync`, same timeout, same output cap). If it fails the
   test fails with `Refraction reset command failed (exit N): …`, which the classifier maps to
   `env`. The first attempt is not reset by the fixture (the runner already did it, or the user's own
   `npx playwright test` is on its own). Flows are not reset between each other; they should clean up
   or not depend on one another.
5. **Before recording.** `refraction_record_start` runs the command for flows of kind `flow` (not
   login flows) before opening the browser; a failure is a tool error and no browser starts. The
   replay that ends a recording is a run, so it resets first.
6. **`refraction_reset`:** runs the command on demand and returns `{ ran, ok, exit_code, output_tail,
   duration_ms }`, or says there is no `reset_command`.
7. **Report** (`packages/runner`, pure renderer plus a writer). One static HTML file,
   `report.html` in the run folder:
   - no JavaScript, no network; a `Content-Security-Policy` meta tag
     (`default-src 'none'; img-src data:; style-src 'unsafe-inline'`); **every** piece of text from
     the app, Playwright or the flow is HTML-escaped
   - a header (project, run id, time, duration, base URL) and the counts by class
   - a card per flow: the class as a word and a colour, the reason, the failing step, expected and
     received, the plain-language steps with passed, failed or not reached and what each was
     expected to show (from the flow file), guardrail notes, console errors, failed requests, and the
     command that opens the trace (`npx playwright show-trace <path>`)
   - screenshots (JPEG, base64) only for flows that did not pass: the failing step's first, then
     the others in flow order, until an 8 MB total; what was left out is stated in the report
   - the brand palette (ADR-0013) for accents; no meaning carried by colour alone
8. **`refraction_report({ run_id? })`:** the latest run by default; writes the report if missing and
   returns `{ run_id, path, url, bytes, images_omitted }`. `refraction_run` returns the same path.
9. **Retention.** After a run (and its report) the runner keeps the newest `keep_runs` runs. It only
   deletes folders directly under `.refraction/runs/` whose name matches
   `YYYYMMDD-HHMMSS-<4 hex>` **and** that contain a `run.json`; never the run just made; `adhoc` and
   anything else is left alone.

## 4. Steps

- [x] 1. **Core.** Files: `packages/core/src/config.ts`, `classify.ts`, `run-result.ts`, tests.
  - `reset_command` and `run.keep_runs` in the config schema.
  - `ClassifyInput.resetError`; an `env` rule for it, and for the message
    `Refraction reset command failed` in a test's error. `RunRecord` gains an optional `reset`
    (`ran`, `ok`, `exit_code`, `output_tail`, `duration_ms`).
  - Tests: config defaults, bounds and strictness; both env paths; reset error beats other errors.
- [x] 2. **Runner: reset and pruning.** Files: `packages/runner/src/reset.ts`, `prune.ts`, `run.ts`,
      `classify-run.ts`, tests.
  - `runReset()`; `runFlows` takes `resetCommand`, does pre-flight then reset, returns the reset
    result and stops on failure; `classifyRun` makes every flow `env` for a reset error.
  - `pruneRuns(projectDir, keep, currentId)` with the narrow rule in 3.9.
  - Tests: success, non-zero exit, timeout (the child is killed), output cap, a command that prints
    to stderr; pruning keeps the newest N, keeps the current run, ignores `adhoc`, plain files, folders
    without `run.json` and names that don't match, and never follows a symlink out of the folder.
- [x] 3. **Runner: the HTML report.** Files: `packages/runner/src/html-report.ts`, `report-files.ts`,
      tests.
  - `renderReport()` (pure) and `writeReport(projectDir, runId)`, which reads `run.json`, the
    evidence files, the flow files and the screenshots.
  - Tests: escaping (a `<script>` and an `onerror=` in a reason, an error message, a step title, a
    console line, a flow name), the CSP tag, no `<script`, class words and counts, steps not reached,
    expectations from the flow, the trace command, screenshots only for flows that did not pass,
    the failing step's screenshot first, the 8 MB cap with the omitted count, an empty run.
- [x] 4. **Fixture and support file.** Files: `packages/support/src/fixture.ts`, `scripts/build.mjs`
      (rebuild), `packages/codegen/src/support.ts`, `files.ts`, tests.
  - The fixture takes `resetCommand`, resets before a retry or repetition, throws the classified
    message on failure; the support file bakes it in (`null` when absent); `regenerateProject` passes
    the config's value.
  - The bundle test's allowed imports gain `node:child_process`; the committed generated source is
    rebuilt.
  - Tests: the support file with and without a command, and its escaping (a command with quotes,
    backticks and `${}` must not break out of the string).
- [x] 5. **Destructive app: a page that depends on earlier data.** Files:
      `examples/destructive-app/src/pages.ts`, `server.ts`, tests.
  - `/counter`: "Add item" adds one and shows `Items: N`; `POST /api/counter/reset` sets it back to
    0 (both recorded in the ledger, so a test can count resets); `/__reset` clears it too.
- [x] 6. **MCP.** Files: `packages/mcp/src/runs.ts`, `reset.ts`, `server.ts`, `recording-state.ts`,
      tests.
  - `executeRun` passes the reset command and `keep_runs`, writes the report, prunes, returns the
    report path and the reset result.
  - `refraction_reset` and `refraction_report` (15 tools); the reset before recording a normal flow.
  - Agent instructions: what `reset_command` is for and that a failed reset is `env`.
- [x] 7. **End-to-end proof.** File: `packages/mcp/test/reset-e2e.test.ts` (a new project folder
      under `examples/demo-app/`).
  - The counter flow is recorded (the ledger shows a reset before recording) and goes active (its
    replay resets first); `refraction_run` with `repeat_each: 3` passes 3 of 3 and the ledger shows
    exactly the expected resets (one before the run, one per repetition after the first); a flaky run
    shows one extra reset for the retry.
  - Control: with `reset_command` removed, `repeat_each: 3` fails from the second repetition (`bug`,
    expected `Items: 1`, received `Items: 2`).
  - A failing reset command: every flow `env` with the output in the reason, no `playwright.json`;
    a hanging one is killed; `refraction_reset` returns the exit code and output tail, or says there
    is no command.
  - The report: written after a run, returned by `refraction_run`, contains the class and the
    failing step, has no `<script`; `refraction_report` returns the latest and rewrites a deleted one.
  - Retention: with `keep_runs: 2`, four runs leave two folders; an `adhoc` folder and a folder
    without `run.json` survive.
- [x] 8. **Docs.** `adr` and `update-core-docs` skills.
  - ADR-0027: the reset command (config only; run by the runner, the generated fixture and
    `refraction_reset`; before recording), the report (static, escaped, size cap) and retention (the
    narrow deletion rule).
  - ARCHITECTURE §2.2 (tool table: `refraction_reset` without `persona?`, `refraction_report`), §2.5
    (reset, report, retention), §3.1 (`reset_command`, `run.keep_runs`); README (a short "Resetting
    data" and "The report" section); PROJECT_PLAN.
- [x] 9. **Close-out.** Biome, typecheck, full tests; changelog; set this plan to `Done`.

## 5. Verification

- **Commands (repo root, Node 24):** `pnpm exec biome check .`, `pnpm typecheck`, `pnpm test`, and
  `node scripts/build.mjs --check` in `packages/support`. Report the real output.
- **Unit:** config, classifier rules, `runReset`, pruning, the renderer (escaping above all), the
  support file.
- **End to end (the counter page and the ledger):** resets happen exactly where designed; without
  them the second repetition fails; failure and timeout paths; report and retention.
- **Regression:** the existing 306 tests, adjusted only where the support file changed.
- **Manual, optional:** open a `report.html` from a failing run in a browser and tell me if anything
  is unclear or ugly.

## 6. Risks & rollback

- **The reset command is arbitrary shell, run by Refraction and by a generated file.** It is the
  user's own command from their committed config. Mitigation: config only, never tool input; it is
  shown in `refraction_reset` results; 2 minute timeout and output cap; documented in the ADR and
  the README.
- **A hung or detached command.** The child runs in its own process group and the group is killed on
  timeout (POSIX); on Windows `taskkill /T` is used. A command that daemonizes on purpose is outside
  what Refraction can stop.
- **Deleting files.** The narrow rule, never the current run, tested with look-alike folders and a
  symlink.
- **Report injection.** Everything is escaped; the CSP forbids scripts and network; tested with hostile
  text in every place text enters.
- **Report size.** The 8 MB cap, and the report says what was left out; the screenshots remain in
  the run folder.
- **Support file grows a capability** (`child_process`). One small function, listed in the bundle
  test and the ADR.
- **Breaking:** none for users; the support file is regenerated before each run.
- **Rollback:** additive except the support file, `runFlows`/`executeRun` and `Recorder.start`.
  Reverting this slice's commits restores slice 3a; regenerate afterwards.

## 7. Deviations

_Filled during implementation._

1. **Step 2, killing a timed-out reset:** `runReset` waits at most 2 seconds after killing the process
   group before it gives up on a pipe that something still holds open. The fixture's version uses
   `spawnSync` with a timeout, which stops only the shell, not its children (stated in ADR-0027).
2. **Step 3, escaping test:** the assertion is on tags (no tag carries an `on…=` handler), not on the
   substring: the escaped payload legitimately still contains the word.
3. **Step 6, `refraction_report` always rewrites** the report from the stored run instead of "writes
   it if it is missing", so `images_omitted` and the byte count are always accurate and a report is
   never stale against the evidence on disk. `refraction_record_finish` also returns the report path.
4. **Step 7, the control run:** without a reset, the failing repetition is also retried, so the last
   attempt saw `Items: 3` (not `Items: 2`); the classifier correctly reports the last attempt, and the
   test asserts "not `Items: 1`".
5. **Not covered by an end-to-end test:** a reset that hangs for 2 minutes (covered by a unit test with
   a short timeout, including that the command's child process is killed) and Windows.
