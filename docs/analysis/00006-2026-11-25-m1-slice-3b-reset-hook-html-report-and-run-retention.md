# Analysis 00006: M1 slice 3b: reset hook, HTML report and run retention

- **Date:** 2026-11-25
- **Status:** Reviewed
- **Type:** feature
- **Related:** ADR-0007, ADR-0024, ADR-0026, analysis 00005 (§3.5 reset, §4.3 R-c, §4.4 E-a, outcome 7 retention); plan 00004; ARCHITECTURE §2.2 (`refraction_reset`, `refraction_report`), §2.5

## 1. Context

Slice 3a made runs guarded and classified. Three promised pieces are left (analysis 00005 outcomes
4, 7 and the report decision H2):

- **Reset.** A flow that changes data can't be replayed again: the second run starts from the
  first run's data. This also bites recording, because the replay that ends a recording runs after
  the recording already changed the data.
- **A report** a person can open: the classes, the plain-language steps, what went wrong and the
  screenshots, without reading JSON.
- **Retention.** Every run writes a folder; nothing deletes them.

This is the last piece of the "run path". It needs few new decisions, but each touches something a
user will notice: a command that Refraction runs on their machine, a file they open, and files it
deletes.

## 2. Current state

- The config has no `reset_command` (the root config is strict, so adding the key is a deliberate
  change). ARCHITECTURE §2.2 lists a `refraction_reset` tool (`persona?` input) and §2.5 says
  "optional `reset_command` before the run". Neither exists.
- A run writes `run.json`, `playwright.json`, `evidence/` and `results/` into
  `.refraction/runs/<id>/` (plan 00004). Nothing reads them but `refraction_run_get`.
- `refraction_record_finish` replays through the same run machinery, so whatever a run does before
  Playwright, the replay does too.
- The generated support file imports only `@playwright/test`, `node:fs` and `node:path`; a test
  enforces that list (`packages/support/test/bundle.test.ts`).
- The destructive app has no flow whose result depends on earlier data.

## 3. Findings

### 3.1 Reset

- Playwright exposes what the fixture needs to reset only for re-runs: `testInfo.retry` and
  `testInfo.repeatEachIndex` (checked in `playwright/types/test.d.ts`). That is exactly the R-c
  decision (analysis 00005): the runner resets once before the run, and the fixture resets again
  before every retry and every repetition after the first.
- Running a command from the fixture means the generated support file imports
  `node:child_process`, and the reset command is baked into the file like the guardrails, so a plain
  `npx playwright test` behaves like a Refraction run. That widens what a generated file can do on
  the user's machine, so it should be one narrow function and stated in an ADR.
- The command comes from `.refraction/config.yaml` only, never from tool input: the same trust as an
  npm script in `package.json`. An agent that can edit the config can also edit `package.json`, so
  this adds no new reach, but it must stay true.
- Failure handling matters more than the happy path. A failing reset is not a test result; the
  classifier needs an `env` rule for it (a distinctive error message from the fixture, and the
  runner's own pre-run failure).
- Recording changes data too. Resetting before `refraction_record_start` gives the recording the same
  starting state that every later run has, so the replay that ends it (which resets before running)
  checks the same thing.
- A hung command must not hang the run: it needs a timeout and a cap on the output kept.

### 3.2 The report

- A report is read by a person who may not have Refraction installed (a teammate, a screenshot in
  an issue), so a single static file is the right shape: no server, no JavaScript, no network.
- **Size is the real constraint.** Measured on the demo app, a step screenshot is about 9 KB and a
  trace about 38 KB, but those pages are tiny. A real page at 1280×720 as JPEG quality 70 is likely
  several times larger (I have not measured a real app). Embedded as base64, 60 screenshots of
  100 KB would give an 8 MB HTML file. Passing flows rarely need screenshots; failing ones do.
- Everything in a report comes from the app or from Playwright (error messages, page text, console
  lines, step titles from the flow), so all of it must be HTML-escaped. A report that renders an
  error message containing `<script>` as markup would be an injection hole in a file people share.
  A restrictive `Content-Security-Policy` meta tag (no scripts, no network, images only from
  `data:`) is a cheap second line.
- Colour must not carry the meaning alone (a class is a word as well as a colour), and the brand
  palette from ADR-0013 can be used for accents.
- The trace can't be opened from a static page; the report shows the command that opens it
  (`npx playwright show-trace <path>`).
- The data is all in `run.json` plus the per-attempt evidence files; the plain-language
  expectations come from the flow files.

### 3.3 Retention

- Deleting files is the one thing in this slice that can destroy something of the user's. The safe
  rule is narrow: delete only folders directly under `.refraction/runs/` whose name matches the run id
  pattern (`YYYYMMDD-HHMMSS-xxxx`) and which contain a `run.json`. The `adhoc` folder (a direct
  `npx playwright test`) and anything the user put there stay.
- Pruning belongs after a run finishes, never deletes the run just made, and keeps the newest N by
  id (ids sort by time).

## 4. Options

### 4.1 Where a reset command runs

- **R-a:** runner only, once before the run. Retries and repeats see dirty data.
- **R-b:** before every test. Safest, slowest.
- **R-c (decided in analysis 00005):** the runner once before the run, and the fixture again before
  every retry and every repetition after the first. Also before `refraction_record_start`.

### 4.2 Screenshots in the report

- **S-a:** embed every screenshot. Simplest; the file can become many megabytes.
- **S-b: embed the screenshots of flows that did not pass, none for passing flows, with a total cap
  (8 MB) that drops images from the largest flows first and says so (recommended).** The passing
  flows' screenshots are still on disk in the run folder.
- **S-c:** thumbnails only. Needs an image-resizing dependency or a second screenshot per step.

### 4.3 Tools

- **`refraction_reset`** (listed in ARCHITECTURE §2.2): runs the configured command on demand and
  returns the exit code and the tail of the output. Without `reset_command` it says there is none.
  The `persona?` input in the table has no meaning for a single command and is dropped.
- **`refraction_report({ run_id? })`:** returns the path (and a `file://` link) of the report of a
  run, the latest by default, writing it if it is missing. It does not open a browser.
- The report is also written at the end of every run, and `refraction_run` returns its path.

## 5. Recommendation

One plan (3b), with these decisions:

1. **Config:** `reset_command` (a string, run from the project root with the user's shell, 2 minute
   timeout, last 8 KB of output kept) and `run.keep_runs` (default 20, 1 to 200). Both strict.
2. **Reset (R-c):** the runner runs it once before Playwright and before the pre-flight; the fixture
   runs it before every retry and repetition after the first; `refraction_record_start` runs it
   before opening the browser for a normal flow. A failure is `env` for every flow, with the command
   output in the reason, and Playwright is not started. The support file gains one function that
   uses `node:child_process`; the bundle test's allowed imports are updated and the change is
   recorded in an ADR.
3. **Report (S-b):** one static HTML file per run, `report.html` in the run folder: a header with
   the counts by class, a card per flow (class as text and colour, the reason, the failing step,
   expected and received, the plain-language steps with pass or fail and what each was expected to
   show, guardrail notes, console errors, the trace command). Screenshots of flows that did not pass
   are embedded, under an 8 MB cap. All text escaped; a CSP meta tag; no JavaScript.
4. **Retention:** keep the newest `keep_runs` runs, pruned after each run, with the narrow rule in
   3.3.
5. **Tools:** `refraction_reset` and `refraction_report` (15 tools in total).
6. **Test app:** a `/counter` page in the destructive app whose result depends on earlier data, a
   reset endpoint the ledger can count, to prove the reset happens exactly where it should and that
   without it the second repetition fails.

An ADR when the plan is approved: the reset command (config only, run by the runner and by the
generated fixture, never from tool input) and the report and retention rules.

## 6. Impact

- **`packages/core`:** config keys; `env` rule for a failed reset in the classifier; report data
  types if needed.
- **`packages/support`:** fixture runs the reset for retries and repetitions; the allowed-imports
  test changes.
- **`packages/codegen`:** the support file bakes in the reset command.
- **`packages/runner`:** `runReset()` (timeout, output cap), the pre-run reset, the HTML renderer,
  pruning.
- **`packages/mcp`:** `refraction_reset`, `refraction_report`, reset before recording, report path in
  the run result.
- **Docs:** ARCHITECTURE §2.2, §2.5, §3.1; README; one ADR.
- **Security:** a generated file now runs a shell command from the config; the report renders
  untrusted text; the pruner deletes files.

## 7. Open questions

1. **Reset command (4.1, R-c):** one shell string in `reset_command`, run from the project root, with
   a 2 minute timeout, and a failure stops the run as `env`. OK? (A different command per persona is
   not planned.)
2. **Reset before recording:** run it before `refraction_record_start` for normal flows (not for
   login flows), so a recording starts from the same state as every run?
3. **`refraction_reset` tool:** include it, as ARCHITECTURE §2.2 lists it?
4. **Screenshots (S-b):** embed screenshots only for flows that did not pass, with an 8 MB cap?
5. **Report file:** written after every run, returned by `refraction_run`, and fetched with
   `refraction_report`; Refraction never opens a browser itself. OK?
6. **Retention:** keep the last 20 runs by default, configurable with `run.keep_runs`, deleting only
   folders that match the run id pattern and contain a `run.json`?
7. **Plan:** one plan for the whole slice?

## 8. Discussion outcomes

Reviewed 2026-11-25. The user accepted every recommendation: "as recommended".

1. **Reset command (Q1):** one shell string `reset_command` in the config, run from the project root
   with the user's shell, 2 minute timeout, last 8 KB of output kept. A failure stops the run as `env`.
2. **Reset before recording (Q2):** yes, before `refraction_record_start` for normal flows (not login
   flows).
3. **`refraction_reset` (Q3):** included; the `persona?` input from ARCHITECTURE is dropped.
4. **Screenshots (Q4, S-b):** embedded only for flows that did not pass, under an 8 MB cap.
5. **Report (Q5):** written after every run, returned by `refraction_run`, fetched with
   `refraction_report`; Refraction never opens a browser.
6. **Retention (Q6):** the last 20 runs by default (`run.keep_runs`), deleting only folders that
   match the run id pattern and contain a `run.json`.
7. **Plan (Q7):** one plan for the slice (plan 00005).
