# Plan 00006: M1 slice 4a: onboarding (`init`, `check_env`, agent rule, prompts)

- **Date:** 2026-12-05
- **Status:** Done
- **Approved:** 2026-12-05
- **Based on:** analysis 00007 (Reviewed). Refines ADR-0006, ADR-0007, ADR-0021. Slice 4a of M1 (4b: `explore`).
- **Changelog:** 00008

## 1. Goal

A new user gets from "Refraction is registered in my coding agent" to "my test user's login is
recorded and checked" by talking to the agent, without editing YAML by hand and without a password
ever passing through the chat. `refraction_init` sets the project up, `refraction_check_env` says
exactly what is still missing and how to fix it, the `setup` prompt walks the agent through it, and
(on request) the agent rule makes the agent re-run flows after every feature.

## 2. Scope

- **In:**
  - project detection (framework, package manager, dev script, candidate URLs) and a probe
  - `refraction_init`: config, `.env.refraction` skeleton, `.gitignore` lines, login flow drafts, the
    agent rule on request
  - `refraction_check_env`: an ordered checklist with blockers and exact fixes; optional real login
  - the agent rule writer (marked block; `CLAUDE.md`, `AGENTS.md`, `.cursor/rules/refraction.mdc`)
  - prompts `setup` and `verify-feature`
  - classifier: a missing browser is `env`
  - docs: one ADR, ARCHITECTURE §2.2, README ("Using Refraction in your own app")
- **Out:** `refraction_explore` and the `propose-flows` prompt (plan 4b); installing packages,
  downloading browsers, starting the dev server (never, per analysis 00007); a batch approval of
  several flows (later, if needed); sample apps and timing (slice 5).

## 3. Design

1. **Detection** (`core`, pure): from `package.json` (if any) and the lockfile names in the folder:
   - package manager by lockfile (`pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`,
     `package-lock.json`; default npm), which decides how commands are written (`pnpm add -D …`,
     `npx …` or `pnpm exec …`)
   - framework by dependency (Next.js, Vite, SvelteKit, Astro, Angular, Nuxt, Remix, Create React App,
     Gatsby) with its usual dev port, and the port written in the `dev` (or `start`) script
     (`--port N`, `-p N`, `PORT=N`), which wins over the default. The default ports come from general
     knowledge and are checked in step 1; the probe is what decides.
   - project name from `package.json`, else the folder name.
2. **Probe:** the candidate URLs (`http://localhost:<port>`) are tried at the same time with a 1.5 s
   pre-flight each. `base_url` from the tool input always wins. No `package.json` (Laravel, Django): the
   user gives `base_url`.
3. **`refraction_init({ base_url?, personas?, add_agent_rule?, agent_rule_target? })`** writes only
   inside the project folder, **creates and never overwrites, appends and never rewrites**:
   - `base_url`: the input, else the single candidate that answered. Several answered: nothing is
     written and the tool returns `needs_input` with the candidates. None answered: the framework's
     default is used and the result says the dev server is not running and which command starts it.
     A `base_url` on a host that is not allowed is refused (only the user loosens guardrails, in the
     config, ADR-0009).
   - `personas`: `[{ name, description? }]`, default one persona `user`. The `setup` prompt has the
     agent ask the user which test users exist.
   - `.refraction/config.yaml` with comments explaining each key (including a commented-out
     `reset_command` example), validated against the schema before it is written.
   - `.gitignore`: append the missing lines among `.env.refraction`, `.refraction/.auth/`,
     `.refraction/runs/`, `.refraction/explore/`, `tests/refraction/.results/`, under a
     `# Refraction` comment. This happens **before** `.env.refraction` exists.
   - `.env.refraction`: created with an empty `REFRACTION_<PERSONA>_USERNAME=` and `_PASSWORD=` per
     persona and a header saying the user fills it in and never pastes it into chat; for an existing
     file, only the missing variable names are appended. Values are never read into a tool result.
   - `.refraction/flows/_login.<persona>.yaml`: a draft with generic steps ("Open the login page",
     "Enter the <persona> test user's email and password", "Sign in", expecting "The signed-in
     area of the app is shown"), unless the flow exists.
   - the agent rule, only when `add_agent_rule` is true (section 3.5).
   - The result lists every file with `created`, `appended`, `unchanged` or `exists (left as is)`, what
     was detected, and the next steps as commands for the detected package manager.
4. **`refraction_check_env({ persona?, try_login? })`** returns `ready`, `blockers` (in order, each with
   a plain-language `fix`), all `checks`, and per persona what is set. In this order:
   1. config readable and valid (fix: `refraction_init`, or the schema error);
   2. `base_url` on an allowed host, plus guardrail warnings;
   3. dev server reachable (fix: the `dev` script, e.g. `pnpm dev`);
   4. `@playwright/test` installed in the project and at least the minimum version (fix: the install
      command); the minimum is checked against the APIs the support file uses in step 1;
   5. Chromium downloaded for Refraction's own Playwright (recording) and for the project's (runs),
      found by asking each copy for its executable path (fix: the install command for that copy);
   6. per persona: `REFRACTION_<P>_USERNAME` and `_PASSWORD` set (read from `.env.refraction` and the
      environment; **only whether they are set** is returned), the login flow's status, whether a
      login state exists;
   7. with `try_login: true` and an active login flow: run it (through the normal run machinery,
      trigger `check`) and report its class;
   8. information only: `reset_command` present, flows by status, the latest run.
5. **The agent rule** (`core`, pure): a fixed text (version 1) between `<!-- refraction:start v1 -->`
   and `<!-- refraction:end -->`. Targets: `CLAUDE.md`, `AGENTS.md`, or `cursor` meaning
   `.cursor/rules/refraction.mdc` (a new file gets frontmatter with a `description` and
   `alwaysApply: true`). Without `agent_rule_target`, the one existing target file is used; none or
   several: nothing is written and the result asks which. Writing: no block → appended after a blank
   line; a block of the same version and text → `unchanged`; an older block → replaced in place; a start
   marker without an end, or two blocks → refused, file untouched. The text:
   - After implementing or changing a user-facing feature, run `refraction_run` for the affected flows
     (all active flows if unsure) before saying you are done.
   - Follow each flow's `next_step`: `bug` → fix the app and run again; `outdated` → record the flow
     again; `env` → tell the user; `guardrail_blocked` → ask the user. Never change a flow's
     expectations to make it pass without asking.
   - Never call `refraction_flow_approve` without the user's explicit confirmation. Never ask for or
     type passwords: the user fills `.env.refraction`.
   - When you add a user-facing feature, propose a flow for it with `refraction_flow_save` and show it
     to the user.
6. **Prompts** (`registerPrompt`, all arguments optional):
   - `setup` (`personas?`): the onboarding script: `refraction_init`; tell the user to fill
     `.env.refraction` themselves; `refraction_check_env` and fix blockers one by one, asking before
     running install commands; show and approve each login flow; record it; `check_env` with
     `try_login`; offer the agent rule.
   - `verify-feature` (`feature?`): after a change: pick the affected active flows (or all), run, act on
     each class, propose a flow for a new feature.
   Both repeat the safety rules (credentials, approval, guardrails).
7. **Classifier:** `Executable doesn't exist` (Playwright's missing-browser error) is `env` with the
   install command in the reason. `RunRecord.trigger` gains `check`.

## 4. Steps

- [x] 1. **Core: detection.** Files: `packages/core/src/project-detect.ts`, tests.
  - `detectProject({ packageJson?, files, folderName })`: framework, package manager, dev script,
    candidate ports in priority order, project name, and command builders (`run`, `add -D`, `exec`).
  - Check the default ports against the frameworks' documentation (record sources in Deviations if
    any differ) and the minimum Playwright version for the support file's APIs.
  - Table-driven tests: each framework, script ports overriding defaults, each package manager,
    no `package.json`, a monorepo-style root with no framework.
- [x] 2. **Core: the agent rule.** Files: `packages/core/src/agent-rule.ts`, tests.
  - `RULE_TEXT`, `applyRuleBlock(existing, { target })` returning the new content and
    `created | appended | updated | unchanged`, or an error for broken markers.
  - Tests: new file per target (`.mdc` frontmatter), append to a file with content, idempotent rerun,
    older version replaced in place, text outside the block byte-for-byte unchanged (including no
    trailing newline and CRLF files), missing end marker and duplicate blocks refused.
- [x] 3. **Core: classifier and run record.** Files: `classify.ts`, `run-result.ts`, tests.
  - The missing-browser `env` rule; `trigger: 'check'`.
- [x] 4. **MCP: `refraction_init`.** Files: `packages/mcp/src/init.ts`, tests.
  - Probing (reusing `preflight`), the file writes in the order of section 3.3, the result.
  - Tests on temp folders: a fresh Vite project with a live server on the script's port; several
    servers answering (`needs_input`, nothing written); none answering (default plus warning); a
    disallowed `base_url` refused; rerun changes nothing; a user-edited config, `.gitignore` and
    `.env.refraction` (with values) left intact, only missing names appended; `.gitignore` written
    before `.env.refraction`; login drafts created once; agent rule only on request, target rules.
- [x] 5. **MCP: `refraction_check_env`.** Files: `packages/mcp/src/check-env.ts`, tests.
  - The checks of section 3.4, the blocker order and fixes, `try_login` through `executeRun`.
  - Tests: each blocker in turn on temp folders (no config, disallowed host, dead server, no
    `@playwright/test`, a version below the minimum, credentials missing, login flow draft); secret
    values never appear in the result (a test fills `.env.refraction` with a marker password and
    searches the whole tool output for it).
- [x] 6. **MCP: prompts and instructions.** Files: `packages/mcp/src/prompts.ts`, `server.ts`, tests.
  - `setup` and `verify-feature`; server instructions mention `refraction_init` and `check_env` first.
  - Tests with the SDK client: listed, fetched with and without arguments, contain the safety rules.
- [x] 7. **End-to-end proof.** File: `packages/mcp/test/onboarding-e2e.test.ts` (a new project folder
      under `examples/demo-app/`, so `@playwright/test` resolves).
  - A Vite-style `package.json` whose `dev` script names the port the demo app runs on: `init`
    detects it; files as designed; `check_env` lists the credentials and the login flow as blockers;
    the test fills `.env.refraction`; `check_env` reports them set and **never their values**; the login
    flow is approved (chat path) and recorded; `check_env` with `try_login` reports the login passing
    and `ready: true`; with the demo app stopped, the dev server is the first blocker and its fix names
    the script; `init` again changes nothing.
  - With `add_agent_rule` on an existing `CLAUDE.md`: the block is appended, the rest untouched; again:
    unchanged. `agent_rule_target: cursor` creates the `.mdc` file.
- [x] 8. **Docs.** `adr` and `update-core-docs` skills.
  - ADR-0028: onboarding writes (create or append only, never overwrite; no installs, downloads or dev
    server), credentials never in chat (only "set or not"), the agent rule block (marked, versioned,
    on request), `check_env` as the onboarding contract.
  - ARCHITECTURE §2.2 (tools and inputs as built, prompts, the rule text, `.mdc`), §3.1 (the files
    init writes). README: "Using Refraction in your own app" becomes "ask your agent to run the setup
    prompt" with the manual steps as a fallback. PROJECT_PLAN §5.1 and §6.
- [x] 9. **Close-out.** Biome, typecheck, full tests; changelog; set this plan to `Done`.

## 5. Verification

- **Commands (repo root, Node 24):** `pnpm exec biome check .`, `pnpm typecheck`, `pnpm test`,
  `node scripts/build.mjs --check` in `packages/support`. Report the real output.
- **Unit:** detection, the rule block (byte-exact around the block), the classifier rule.
- **Tool tests:** every `init` write rule and every `check_env` blocker on temp folders; the secret
  never appears in any tool output.
- **End to end:** the onboarding path above through the built server.
- **Regression:** the existing 350 tests.
- **Manual (please):** in a real Claude Code session in a small app of yours, run the `setup` prompt
  (`/mcp__refraction__setup` or as Claude Code lists it) and tell me where it was unclear or slow.
  This is the first real measurement for the 15-minute goal.

## 6. Risks & rollback

- **Writing into the user's repo.** Create or append only, never overwrite, everything listed in the
  result; tested against user-edited files. Git is the backstop.
- **Editing a file the agent obeys** (the rule). Only the fixed text between markers, only on request,
  refused when the markers look broken.
- **Reading `.env.refraction`.** It is read to check which names are set; values never enter a result
  or a log. A test searches every output for a marker password.
- **Wrong detection.** The probe decides, and `base_url` can always be given; several answers stop
  `init` instead of guessing.
- **Requiring the project's Playwright inside the MCP process** to ask for its browser path runs the
  user's installed package code. It is the user's own dependency; if it can't be loaded, the check
  reports it instead of failing.
- **Host differences** (prompt display and arguments, Cursor rule format from secondary sources): all
  arguments are optional; the `.mdc` format is easy to correct if Cursor differs.
- **Rollback:** additive (new files and tools); reverting this slice's commits removes it.

## 7. Deviations

_Filled during implementation._

1. **Step 7 found a credential leak that existed since M0 (fixed).** Playwright's AI snapshot shows
   the value of text and password fields (`textbox "Password": admin-pass-123`), so the snapshot
   returned after the agent typed `{{persona.password}}` carried the real password to the agent and
   its model. The M0 test only checked generated files. Fix: `Session` redacts the persona's username
   and password from every snapshot and every error message (`redactSecrets`, `[redacted secret]`;
   values under four characters only where a snapshot shows a field value). The session test, the M0
   end-to-end test and the onboarding end-to-end test now search every tool output for the
   credentials. Recorded in ADR-0028.
2. **Step 5 found that `require.resolve` lies about the project's packages.** Node also searches
   `NODE_PATH`, which pnpm sets for scripts, so `@playwright/test` "resolved" from Refraction's own
   store in a folder that had none. New `findProjectPackage()` (walks up the project's own
   `node_modules`) is used by `check_env` and by the runner's `resolvePlaywrightCli`, which now says
   how to fix a missing install instead of throwing `MODULE_NOT_FOUND`.
3. **Step 1, sources:** the minimum Playwright version (1.48, for `routeWebSocket`) was checked against
   the release notes. The default dev ports are from general knowledge and were not checked one by
   one; the probe decides and `base_url` can always be given.
4. **Step 5, a known limit:** the browser check asks each Playwright copy for its full Chromium path. An
   install with `--only-shell` (headless shell only) is reported as missing, although headless runs
   would work; recording headed needs the full browser anyway.
5. **Step 6:** the server now declares the `prompts` capability. **Step 4:** when the config exists,
   `init` ignores `personas` and `base_url` from the input and says so (it never rewrites the config).
