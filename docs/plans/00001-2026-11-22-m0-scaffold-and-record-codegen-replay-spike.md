# Plan 00001: M0 scaffold and record → codegen → replay spike

- **Date:** 2026-11-22
- **Status:** Done
- **Approved:** 2026-11-22
- **Based on:** analysis 00002 (ADR-0014 … ADR-0018)
- **Changelog:** 00003

## 1. Goal

A pnpm monorepo where an agent, through Refraction's MCP tools, records a login flow and a "create
invoice" flow on the demo app. Refraction generates Playwright specs from those recordings
deterministically (locators from `normalize()`, secrets from env), and the specs **replay green
10/10**. This is proven by an automated test that simulates the agent and by a manual Claude Code
session.

## 2. Scope

- **In:**
  - repo scaffold and toolchain (ADR-0014, ADR-0015)
  - `packages/core`, `browser`, `codegen`, `runner` and `mcp` (M0 tools only)
  - `examples/demo-app`
  - an automated end-to-end proof test and a manual Claude Code demo
  - updates to the core docs
- **Out:**
  - guardrails (moved to M1)
  - explore, flow CRUD and approval, YAML flow files, failure classification, healing, HTML report
  - `init` and the agent rule; sync; api and web
  - CI for this repo; publishing to npm
  - non-Windows verification (we build cross-platform, but only verify on Windows in M0)

## 3. Steps

- [x] 0. **Prerequisites (user's machine).** Node.js is not installed today.
  - Install **nvm-windows** (via winget), then `nvm install 24` and `nvm use 24` (user's request at approval).
  - `corepack enable`, so pnpm comes from `packageManager`.
  - Confirm `node -v` shows 24.x and `pnpm -v` works.
  - I'll ask before running any install command.
- [x] 1. **Root scaffold.** Files: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`,
      `biome.json`, `vitest.config.ts`, `.nvmrc`, `.gitignore` additions.
  - `package.json`: private; `packageManager: pnpm@<current 10.x>`; `engines.node >=22`; scripts
    `lint`, `format`, `typecheck`, `test`, `build`, `demo`.
  - Workspace: `packages/*` and `examples/*`.
  - `tsconfig.base.json`: strict, ES2023, `module`/`moduleResolution` `NodeNext`,
    `verbatimModuleSyntax`.
  - `biome.json`: recommended rules, formatter with 2 spaces and LF, ignore `dist`.
  - Vitest: projects per package.
  - `.nvmrc`: 24.
  - Pin exact versions: `@playwright/test`/`playwright` 1.65.x, `@modelcontextprotocol/server` 2.x,
    `zod` 4.x, Biome 2.x, Vitest, TypeScript, tsdown.
- [x] 2. **`packages/core`.** Files: `src/config.ts`, `src/flow.ts`, `src/recording.ts`,
      `src/secrets.ts`, `src/locator-quality.ts`, `src/index.ts`, tests.
  - Zod v4 schemas:
    - minimal config: `base_url`; `personas` (name → env var names); `browser` (`headed_record`,
      `test_id_attribute`)
    - inline flow: `id`, `name`, `persona`, `kind` (`flow` | `login`), `steps[{ id, do, expect[] }]`
    - recording: an ordered list of `action` or `expect` entries with `step_id`, `locator_code`,
      `action`, `value` or `secret_ref`, `expect_kind`, `expected`
  - Secret placeholders: `{{persona.username}}` / `{{persona.password}}` resolve to
    `REFRACTION_<PERSONA>_<FIELD>`. Resolved values are never stored.
  - Locator quality check: flags CSS selectors, `nth(`, and long text.
  - Unit tests for all of the above.
- [x] 3. **`examples/demo-app`.** Vite + React (react-router) + a Hono API in one process
      (`@hono/vite-dev-server`) on `http://localhost:5173`. In-memory data.
  - Seeded personas: `admin@demo.test` and `member@demo.test`. Passwords live in
    `examples/demo-app/.env.example`, and the test env sets `REFRACTION_ADMIN_*` /
    `REFRACTION_MEMBER_*`.
  - Pages:
    - `/login`
    - `/invoices`: a list, with "Delete" visible only to admin
    - `/invoices/new`: customer select, item, amount, live total, "Save as draft" → toast
      "Invoice saved" → back to the list with status "Draft"
    - "Send invoice": not used in M0 flows; kept for M1 guardrail tests
  - API: `POST /api/login`, `POST /api/logout`, `GET/POST /api/invoices`,
    `DELETE /api/invoices/:id`, `POST /api/__reset`.
  - Real `<label>`s and roles so the locators are good, plus a few `data-testid`s for the
    test-id path.
  - A small API smoke test.
- [x] 4. **`packages/browser`.** Files: `src/session.ts`, `src/recorder.ts`, `src/env.ts`, tests.
  - `Session`: launches Chromium, headed or headless; context `baseURL`; sets `testIdAttribute`;
    optional `storageState`.
  - `snapshot()` returns `page.ariaSnapshot({ mode: 'ai' })`, optionally scoped to a ref.
  - `act({ ref, action, value | secret_ref, step_id })`:
    - resolve `page.getByRef(ref)`, then `normalized = await loc.normalize()`
    - assert that `normalized` resolves to exactly one element
    - perform the action on `normalized` (`navigate`, `click`, `fill`, `select`, `check`, `press`,
      `wait_for`)
    - record `normalized.toString()` with its quality flags
    - return the new snapshot
  - `expect({ kind, ref?, expected, step_id })`: evaluate now with web-first semantics (`visible`,
    `text`, `url`, `count`, `value`) and record it.
  - Secrets are resolved from `process.env`, after `process.loadEnvFile('.env.refraction')` if that
    file exists.
  - Integration tests run against the demo app, started in Vitest `globalSetup`.
- [x] 5. **`packages/codegen`.** Files: `src/spec.ts`, `src/config-file.ts`, golden-file tests.
  - Recording → spec text:
    - header comment, `// step:<id> <do>` markers, actions, `expect(...)` web-first assertions
    - secrets become `process.env.REFRACTION_…`
    - flow specs use `test.use({ storageState })`
  - Login recordings → `<persona>.setup.ts` that saves `.refraction/.auth/<persona>.json`.
  - A generated `tests/refraction/playwright.config.ts`: a `setup` project for login specs, and a
    `flows` project that depends on `setup`. It also sets `baseURL`, `testIdAttribute`, workers 1,
    and retries 0 (M0).
  - Recordings are saved to `.refraction/recordings/<flow-id>.json` (committed: the source for
    regenerating specs).
- [x] 6. **`packages/runner`** (minimal). Files: `src/run.ts`, tests.
  - Spawn the Playwright CLI (`process.execPath` + resolved `@playwright/test` CLI) with the
    generated config, `--reporter=json`, optional `--grep` and `--repeat-each`.
  - Parse the JSON into `{ passed, failed, flaky, tests[{ title, status, error? }] }`.
- [x] 7. **`packages/mcp`.** Files: `src/server.ts`, `src/tools/*.ts`, `src/state.ts`,
      `tsdown.config.ts`, the `bin` entry `refraction-mcp`.
  - MCP SDK v2: `McpServer` + `serveStdio`, Zod v4 input schemas, all logs to stderr.
  - Tools:
    - `refraction_record_start({ flow, project_dir? })`: launches a headed session; loads storage
      state for non-login flows; returns a snapshot
    - `refraction_snapshot({ ref? })`
    - `refraction_act`, `refraction_expect`
    - `refraction_record_finish`: writes the recording, spec and config, replays once, and returns
      the result and the spec path
    - `refraction_run({ flow_ids?, repeat_each? })`
  - The project dir defaults to `process.cwd()`.
  - Each tool returns structured JSON plus a `next_step` hint.
  - Build with tsdown into ESM `dist/`.
- [x] 8. **Automated end-to-end proof.** File: `packages/mcp/test/e2e.test.ts`.
  - Start the demo app, then reset it.
  - Connect an MCP client (SDK v2 client over stdio) to the built server, with headless forced
    through an env override.
  - Simulate the agent:
    1. Record `_login.admin` by reading refs from each snapshot and filling the
       `{{persona.*}}` placeholders.
    2. Record `create-invoice`.
  - Assert the generated spec contains no secret values and that its locators use
    role, label or test id.
  - `refraction_run` with `repeat_each: 10` → 10/10 passed.
- [x] 9. **Manual Claude Code demo.**
  - `pnpm build`, then `claude mcp add refraction -- node <repo>/packages/mcp/dist/index.js`, with
    the demo app running.
  - In a fresh Claude Code session, ask it in plain language to record "admin logs in and creates a
    draft invoice for Acme Corp".
  - Then run 10 times.
  - Record the transcript summary, the snapshot sizes (tokens) and any friction in the changelog.
- [x] 10. **Close-out.**
  - `update-core-docs`:
    - ARCHITECTURE §2.4 (normalize + quality check), §2.5 (login setup project, recordings dir),
      §3.1 (secret placeholders, `.refraction/recordings/`), §7 (Node ≥22, toolchain, MCP SDK v2,
      Playwright 1.65)
    - PROJECT_PLAN §6 (M0 done; guardrails moved to M1)
  - Write the changelog; set this plan to `Done`.

## 4. Verification

- **Commands (from the repo root):** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`. All
  must pass, and I'll report real output.
- **Unit tests:**
  - core: schemas, secret placeholder resolution, locator quality flags
  - codegen: golden spec and config output, and no secrets in the output
  - runner: JSON report parsing (from fixture reports)
- **Integration tests:** browser session against the demo app. `normalize()` returns a role or label
  locator for the form fields and buttons, and it resolves to exactly one element.
- **End-to-end:** step 8, with 10/10 green replays (the M0 exit criterion).
- **Manual:** step 9 in Claude Code.

## 5. Docs impact

- **Core docs to update:** ARCHITECTURE (§2.4, §2.5, §3.1, §7); PROJECT_PLAN (§6 M0 status and the
  guardrail move).
- **New ADRs:** none expected (ADR-0014 … ADR-0018 are already recorded). A new ADR is needed if
  `normalize()` turns out to be insufficient and we have to change locator strategy.

## 6. Risks & rollback

- **`normalize()` picks weak locators** (for example text that includes dynamic values). Mitigation:
  the quality check flags them, and the demo app uses proper labels and test ids. If it's frequent,
  that's an analysis topic for M1 (prefer `data-testid` suggestions).
- **The MCP SDK v2 API differs from its docs:** check against the installed package's types while
  doing step 7, and record any change as a deviation.
- **Playwright 1.65 breaking changes:** pin the exact version and read its notes during step 1.
- **Windows-specific paths and child processes:** use `path`/`url` helpers and `process.execPath`,
  and avoid shell-specific commands.
- **Flaky replays:** use web-first assertions only, never fixed sleeps, and reset the demo app
  before runs. Any flake fails the exit criterion and gets investigated, not retried away.
- **Rollback:** all new code lives in new directories. Reverting the M0 commits restores the
  docs-only repo.

## 7. Deviations

_Filled during implementation._

1. **Step 0 (at approval, 2026-11-22):** the user asked for Node to be installed through **nvm**
   (nvm-windows), not a direct installer. Installed nvm-windows 1.2.2 (winget) and Node 24.22.3.
2. **Step 1, versions:** the current releases are newer than the plan assumed: pnpm **12.21.0** (not
   10.x), TypeScript **7.0.2** (the native compiler), Vitest **5.1.1**, Vite 8, React 19.3,
   react-router 8. All are pinned exactly.
3. **Step 1, module resolution:** `tsconfig.base.json` uses `module: Preserve` +
   `moduleResolution: Bundler` instead of `NodeNext`. Internal packages export TypeScript source, so
   only Vitest and tsdown consume them, and Node never runs them directly.
4. **Step 1, Biome:** Biome 2.6 also formats Markdown. The first `pnpm format` reformatted the docs
   (table alignment, blank lines) and broke the skills' YAML frontmatter. Fixes: Markdown and
   `docs/assets` are excluded from Biome, and the frontmatter was repaired. The cosmetic doc
   reformatting is still in the working tree, pending the user's decision. The deprecated
   `linter.rules.recommended` was removed (recommended is the default).
5. **Step 2:** added `loadConfig()` (`.refraction/config.yaml`, `yaml` dependency) to `core`. The
   MCP server needs it to read `base_url` and personas.
6. **Step 4, snapshot settling:** after clicking a client-side link, the first e2e run captured the
   *previous* page's snapshot, because single-page-app route changes have no page load. Fix: the
   session also waits for the DOM to be quiet (no mutations for 200 ms, at most 3 s) before
   snapshotting.
7. **Step 4, locators:** `normalize()` produced `getByLabel('CustomerChoose a customerAcme')` for a
   `<select>` wrapped in its `<label>`, and `getByText('Invoice saved')` for a status region (a
   circular assertion). Fix: when `normalize()` returns a text-based locator, prefer
   `getByRole(role, { name, exact: true })` if it uniquely matches the same element. Also found:
   **any aria snapshot invalidates refs**, so the element handle and `normalize()` must be resolved
   before reading the element's role. Recorded as ADR-0019 (refines ADR-0017).
8. **Step 4:** the `wait_for` action was dropped (Playwright auto-waits, and expectations poll). A
   `hidden` expectation was added. `src/env.ts` became `loadProjectEnv()` in `recorder.ts`.
9. **Step 6:** the runner gained a `files` filter (spec file names), which `record_finish` and
   `refraction_run` use instead of `--grep`.
10. **Step 7:** added a seventh tool, `refraction_record_abort`. The files are `server.ts` +
    `recording-state.ts` instead of `tools/*` + `state.ts`. `REFRACTION_PROJECT_DIR` and
    `REFRACTION_HEADLESS=1` env overrides were added for tests.
11. **Step 8:**
    - The e2e project lives in `examples/demo-app/.refraction-e2e/` (gitignored), so generated specs
      resolve `@playwright/test` from the demo app (added as a dev dependency).
    - The demo app has its own `vitest.config.ts` so Vitest doesn't pick up generated Playwright specs.
    - The root `pnpm test` builds the MCP bundle first.
    - `repeat_each: 10` runs without a data reset between repeats, so the flow's assertions are
      data-independent (the toast and the URL, not a specific new row). A proper reset hook
      (`reset_command`) is M1 work.
12. **Step 9 prep:** added `examples/demo-project/`, a user-style project with
    `.refraction/config.yaml` for the demo app, `@playwright/test`, and `.env.refraction.example`.
    Its generated outputs and `.env.refraction` are gitignored. Claude Code is started from this
    folder for the manual demo.
13. **Step 9 (2026-11-24):** the user ran the demo in Claude Code and reported that the MCP server
    ran successfully. The transcript summary, snapshot sizes and friction notes the plan asked for
    were not recorded. Also, the plan and analysis 00002 say `dist/index.js`; the real bundle is
    `dist/index.mjs` (the README was corrected).
14. **Verification environment:** the final run was on macOS with Node 24, not Windows. Node 22's
    corepack (0.34) can't run pnpm 12; see changelog 00003 follow-ups.
