# Changelog 00006: M1 slice 3a: the run path (guard, evidence, classifier)

- **Date:** 2026-11-25
- **Plan:** 00004
- **Analysis:** 00005
- **Type:** feature

## Summary

Running a flow is now guarded, leaves evidence, and says what kind of failure it found. Generated
specs go through a generated support file that applies the guardrails at run time, takes a
screenshot per step and writes an evidence file per attempt. `refraction_run` returns, for each flow,
one of `passed`, `bug`, `outdated`, `env`, `flaky`, `guardrail_blocked` or `unknown`, with a
plain-language reason, the failing step, expected and received values, and where the evidence is.
A drifted locator can no longer click a risky button, a dead dev server is one clear `env` result,
and an `outdated` flow becomes `stale`.

## Changes

### MCP & packages (`packages/*`)

1. `packages/core`:
   - `classifyTest()`, a pure classifier over Playwright's result and the evidence, in the order
     guardrail, env, flaky, outdated, bug, unknown. It reads Playwright's error wording and strips
     colour codes; a login whose own expectation fails is `env`.
   - Schemas for evidence, classified results and the stored run record (`run-result.ts`).
   - Config `run: { retries }` (default 1, 0 to 3), strict like the rest.
   - `describeInPage` moved here from `packages/browser` so record mode and the in-page guard share
     it; `describeTarget` is exported (the text approvals match on); a `./engine` entry exports the
     guardrail engine without `zod`.
2. `packages/support` (new, `@refraction/support`):
   - `src/page.ts`: the in-page guard, a capture-phase listener in every frame for `click`,
     `auxclick`, `submit` and Enter in a field. It describes the real target (through the shadow DOM),
     runs the same `assessAction`, cancels a risky action that is not approved and reports it.
   - `src/fixture.ts`: the Playwright fixture. It applies the network rules, closes WebSockets to
     other hosts, owns the only dialog handler, takes a JPEG screenshot per step and writes evidence
     per attempt (steps, decisions with their step, console and page errors, failed requests,
     responses of 500 or more). It provides `step`, `acceptNextDialog` and the `approvedRisky` option.
   - `scripts/build.mjs` bundles both into `src/generated/support-source.ts` (committed; a test fails
     if it is stale).
3. `packages/codegen`:
   - New spec shape: `import { expect, test } from './_refraction'`, one `step(id, text, body)` per
     flow step, `acceptNextDialog()` instead of `page.once('dialog')`, `approvedRisky` in
     `test.use(...)`, and a `// refraction-gen: 2` marker.
   - `generateSupportFile()` writes `tests/refraction/_refraction.ts` with the project's guardrails
     baked in. The generated config adds retries from `run.retries`, `serviceWorkers: 'block'`,
     `acceptDownloads: false`, action and navigation timeouts (10 s, 30 s), expectations at 5 s,
     `REFRACTION_TIMEOUT_MS` to shorten them, and output into the run folder.
   - `regenerateProject()` rewrites specs, setups, the support file and the config from the
     recordings, the flow approvals and `config.yaml`; `approvedRisky` is the recording's risky
     targets whose step the flow's current approval still lists.
4. `packages/runner`:
   - `runFlows()` makes a run folder `.refraction/runs/<id>/`, does a 3 second pre-flight request to
     `base_url` (a dead server means no Playwright, every flow `env`), runs Playwright and attaches
     the evidence files.
   - `parseReport()`, `readEvidence()`, `newRunId()`, `preflight()` and `classifyRun()`, which
     produces one result per flow (the first repetition that did not pass represents a flow run with
     `repeat_each`).
5. `packages/mcp`:
   - `refraction_run` regenerates the project, runs, classifies, stores `run.json`, marks `outdated`
     flows `stale`, and returns per flow the class, reason, failing step, expected and received,
     guardrail notes, evidence paths and a `next_step` for the agent.
   - New `refraction_run_get({ run_id })` (13 tools in total).
   - `refraction_record_finish` replays through the same machinery and returns
     `replay: { ok, class, reason, run_id, … }`; only `passed` makes the flow active.
6. `examples/destructive-app`: a `/drift` page with modes (`safe`, `risky`, `renamed`, `broken`,
   `flaky`, `unavailable`) set through `setMode()` or `GET /__mode?name=`.

### Docs / Infra

1. `docs/DECISIONS.md`: ADR-0024 (generated support file, regenerated before every run), ADR-0025
   (run-mode guard), ADR-0026 (classification, evidence and `unknown`).
2. `docs/ARCHITECTURE.md`: §2.3 run mode, §2.5 execution, support file, evidence and the new
   classification table, §3.1 file tree and the `run` config, status line.
3. `docs/PROJECT_PLAN.md`: M1 status. `README.md`: "What a run tells you", the tools table, status.
4. `biome.json` excludes `**/generated`; `.gitignore` and the demo app's Vitest config cover all
   `.refraction-e2e*/` folders.

## Verification

Run on macOS, Node 24.22.3, pnpm 12.21.0, on 2026-11-25:

1. Build: `pnpm test` builds the MCP bundle first (`dist/index.mjs`); `node scripts/build.mjs --check`
   in `packages/support` — up to date
2. Lint/typecheck: `pnpm exec biome check .` — pass (106 files); `pnpm typecheck` — pass in all 8
   packages
3. Tests: `pnpm test` — **306 passed, 0 failed** in 20 files (211 before this slice). New or changed:
   - `core/test/classify.test.ts`: every class with real Playwright messages, the precedence rules,
     flaky, login failure, colour codes, step titles, expected and received, schemas.
   - `support/test/bundle.test.ts` and `page-guard.test.ts`: the committed source is up to date; the
     page bundle has no imports, no `zod`; the fixture imports only Playwright and two Node modules;
     the engine files import only each other. In a real browser, the page guard stops risky buttons,
     a destructive form action, Enter-submit, a destructive link and an external link; lets safe
     actions through; honours an approved target by its exact text; forwards label clicks to their
     control; ignores page-sized containers; judges small custom clickables; sees through shadow DOM
     and into iframes; survives navigation. A known-limit test shows `document.open()` drops it, and
     a control test shows the same click reaches the ledger without it.
   - `codegen/test/spec.test.ts` and `regenerate.test.ts`: the new spec, config and support file;
     regeneration is deterministic, drops a risky target when its step is no longer approved or the
     flow was edited, moves an old spec to the new shape, skips an unreadable recording.
   - `runner/test/runner.test.ts`: report parsing, flow ids, pre-flight against a live, a failing and
     a silent server, evidence files, run ids, and `classifyRun` (login failure, missing results,
     notes for non-failing blocks, attempts and durations, evidence paths relative to the run).
   - `destructive-app/test/app.test.ts`: the `/drift` modes.
   - `mcp/test/run-e2e.test.ts`, through the built server: a stored run with a screenshot per step
     and `refraction_run_get`; `guardrail_blocked` with the ledger clean and the flow still active;
     `outdated` making the flow stale and a re-record from stale without a new approval; `bug` with
     expected and received, screenshot and trace on disk; `flaky`; `env` for a 503; an approved
     delete passing at run time with one `DELETE`, then `guardrail_blocked` after the approval is
     withdrawn; an old spec regenerated; `unknown` for a spec that fails to load; `env` with no
     Playwright run when the dev server is down.
   - `mcp/test/e2e.test.ts`: the M0 flows still replay 10/10 through the new shape; a wrong password
     makes the login and the flows after it `env`.

## Breaking changes / migration

- Specs now import from `./_refraction` and use `step(...)`; existing specs are rewritten on the next
  run or recording. Hand edits of generated files are overwritten.
- `refraction_run` returns per-flow classes instead of counts; `refraction_record_finish` returns
  `replay: { ok, class, reason, run_id, … }`.
- Config accepts `run: { retries }`. Unknown keys are still rejected.

## Follow-ups

- **Plan 3b:** `reset_command` (once before the run, plus before every retry and repeat), the local
  HTML report with `refraction_report`, and keeping the last 20 runs. Flows that change data still
  can't replay repeatedly until then.
- Known limits (in ADR-0025 and the README): an app that rewrites its document with `document.open()`
  drops the in-page guard; mouse-down handlers that act before the click are not judged; a plain
  element with more than 80 characters of text is not judged by its text; the 5 second window for
  risky HTTP after an approved click is a heuristic.
- Classification reads Playwright's error wording; a Playwright upgrade that changes it fails a test
  instead of silently misclassifying.
- `run-e2e.test.ts` takes about two minutes (real browsers); `pnpm test` takes about a minute and a
  half in total because files run in parallel.
- `pnpm install` still prints "Agent skills awaiting approval: tsdown" (new in this slice: tsdown is
  now also a dependency of `@refraction/support`). It doesn't affect the build or the tests.
