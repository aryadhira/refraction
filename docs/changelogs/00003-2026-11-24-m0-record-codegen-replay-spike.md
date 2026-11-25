# Changelog 00003: M0 record → codegen → replay spike

- **Date:** 2026-11-24
- **Plan:** 00001
- **Analysis:** 00002
- **Type:** feature

## Summary

M0 is done. An agent can record a login flow and a "create invoice" flow in a real browser through
Refraction's MCP tools. Refraction generates Playwright specs from those recordings
deterministically, and the specs replay green 10 out of 10 times. Guardrails were moved to M1
(analysis 00002).

## Changes

### MCP & packages (`packages/*`)

1. `packages/core`: Zod v4 schemas for config, inline flows and recordings. `loadConfig()` reads
   `.refraction/config.yaml`. Secret placeholders `{{persona.username}}` / `{{persona.password}}`
   resolve to `REFRACTION_<PERSONA>_<FIELD>`, and resolved values are never stored. A locator
   quality check flags CSS selectors, positional locators (`nth(`) and long text.
2. `packages/browser`: `Session` launches Chromium (headed or headless). It returns AI snapshots
   (`ariaSnapshot({ mode: 'ai' })`) with element refs. `act()` supports `navigate`, `click`, `fill`,
   `select`, `check`, `uncheck` and `press`; `expect()` supports `visible`, `hidden`, `text`,
   `value`, `count` and `url`. Locators come from `getByRef(ref).normalize()`. A text-based result
   is replaced by `getByRole(role, { name, exact: true })` when that matches exactly the same
   single element (ADR-0017, ADR-0019). After each action the session waits for load states and a
   quiet DOM (200 ms, at most 3 s) before the next snapshot.
3. `packages/codegen`: turns a recording into a Playwright spec with `// step:<id>` markers.
   Secrets are emitted as `process.env.REFRACTION_…`. Login recordings become
   `_login.<persona>.setup.ts`, which saves `.refraction/.auth/<persona>.json`. It also generates
   `tests/refraction/playwright.config.ts` with a `setup` project and a `flows` project that depends
   on it (workers 1, retries 0). Recordings are saved to `.refraction/recordings/<flow-id>.json`.
4. `packages/runner`: runs the user's project `@playwright/test` CLI with the generated config and
   the JSON reporter, parses the result into passed, failed and flaky counts, and supports a spec
   file filter and `--repeat-each`.
5. `packages/mcp`: MCP server on SDK v2 (`serveStdio`, Zod v4 schemas, logs to stderr), bundled by
   tsdown into `dist/index.mjs` with the bin `refraction-mcp`. Seven tools:
   `refraction_record_start`, `refraction_snapshot`, `refraction_act`, `refraction_expect`,
   `refraction_record_finish` (writes the recording and spec, replays once),
   `refraction_record_abort` and `refraction_run`. Env overrides: `REFRACTION_PROJECT_DIR`,
   `REFRACTION_HEADLESS=1`.
6. `examples/demo-app`: Vite + React + Hono invoices app on `http://localhost:5173`, with in-memory
   data and seeded personas (`admin@demo.test`, `member@demo.test`). `POST /api/__reset` resets it.
7. `examples/demo-project`: a user-style project (`.refraction/config.yaml`,
   `.env.refraction.example`) used for the manual Claude Code demo.

### Docs / Infra

1. Monorepo scaffold: pnpm 12 workspace, TypeScript 7, Biome 2.6, Vitest 5, `.nvmrc` (24),
   `engines.node >=22` (ADR-0014, ADR-0015).
2. New ADRs 0014 … 0019 in `docs/DECISIONS.md` (Node policy, toolchain, MCP SDK v2, locators from
   `normalize()`, persona login setup flows, role locators preferred).
3. `docs/ARCHITECTURE.md`: §2.4, §2.5, §3.1 and §7 describe the M0 behaviour; the status line now
   says M0 is implemented and the rest is designed.
4. `docs/PROJECT_PLAN.md`: M0 marked Done; guardrails moved to M1.
5. `README.md`: setup and demo guide. The `claude mcp add` commands and one other reference now
   point at `packages/mcp/dist/index.mjs` (they said `index.js`, which the build never produced).

## Verification

Run on macOS with Node 24.22.3 and pnpm 12.21.0 on 2026-11-24:

1. Build: `pnpm test` builds the MCP bundle first (`dist/index.mjs`, 33 kB) — pass
2. Lint/typecheck: `pnpm exec biome check .` — pass (58 files, no fixes); `pnpm typecheck` — pass
   in all 6 packages
3. Tests: `pnpm test` — 27 passed, 0 failed, in 6 files:
   - core: schemas, secret placeholders, locator quality
   - codegen: golden spec and config output, no secrets in output
   - runner: JSON report parsing
   - browser: session integration against the demo app
   - demo-app: API smoke test
   - mcp: end-to-end test that records `_login.admin` and `create-invoice` through the built
     server and replays them with `repeat_each: 10` — 10/10 passed
4. Manual Claude Code demo (plan step 9): the user reported that the MCP server ran successfully in
   Claude Code. No transcript, snapshot sizes or friction notes were recorded, so those M0 data
   points are missing.

## Breaking changes / migration

None. This is the first implementation.

## Follow-ups

- Guardrail layers 1–4, `init`, `check_env`, `explore`, flow files and the flow lifecycle, the
  failure classifier, the local HTML report and a `reset_command` hook are M1 scope.
- `repeat_each: 10` runs without resetting the data between repeats, so flow assertions are
  data-independent. A reset hook is needed in M1.
- Corepack in Node 22.22 (0.34) can't run pnpm 12 and writes a bad cache entry. Use Node 24
  (`nvm use 24`) or upgrade corepack; consider a note in the README requirements.
- Verification so far is on Windows (M0 development) and macOS (this run). Linux is untested.
