# Changelog 00008: M1 slice 4a: onboarding (`init`, `check_env`, agent rule, prompts)

- **Date:** 2026-12-05
- **Plan:** 00006
- **Analysis:** 00007
- **Type:** feature, plus a security fix

## Summary

A project can now be set up by talking to the coding agent. `refraction_init` detects the dev server and
writes the config, the ignore rules, an empty `.env.refraction` and draft login flows;
`refraction_check_env` lists what is still missing, in order, with the exact fix; the `setup` prompt
walks the agent through it; and, on request, a marked agent rule makes the agent re-run flows after
every feature. Building it found and fixed a credential leak that existed since M0: page snapshots
returned to the agent showed the typed password.

## Changes

### MCP & packages (`packages/*`)

1. **Security fix (`packages/browser`).** Playwright's AI snapshot shows the value of text and password
   fields, so after the agent typed `{{persona.password}}` the next snapshot carried the real password
   to the agent and its model provider. `Session` now redacts the persona's username and password from
   every snapshot and every error message (`redactSecrets`, `[redacted secret]`; values under four
   characters only where a snapshot shows a field value).
2. `packages/core`:
   - `detectProject()` and `commandsFor()`: framework (Next.js, Nuxt, Remix, SvelteKit, Astro, Angular,
     Gatsby, Create React App, Vite), package manager by lockfile, dev script and the port written in
     it, candidate ports, project name; commands in the project's package manager's form.
   - The agent rule: `RULE_BODY` (version 1), `applyRuleBlock()` with markers, `.mdc` frontmatter for
     Cursor, idempotent, in-place updates, refusal of broken markers, CRLF-aware.
   - Classifier: a missing browser (`Executable doesn't exist`) is `env`, with the install command.
     `RunRecord.trigger` accepts `check`.
3. `packages/runner`: `findProjectPackage()` finds a package in the project's own `node_modules`
   (`require.resolve` also searched `NODE_PATH` and found Refraction's own copy);
   `resolvePlaywrightCli` uses it and explains a missing install.
4. `packages/mcp`:
   - `refraction_init({ base_url?, personas?, add_agent_rule?, agent_rule_target? })`: probes candidate
     URLs (asks when several answer; refuses a host that is not allowed), then creates or appends only:
     a commented `.refraction/config.yaml` (validated before writing), `.gitignore` lines (before the env
     file), `.env.refraction` with empty values (mode 600; only missing names appended to an existing
     one), a draft `_login.<persona>` flow per persona, and the agent rule when asked. A second run
     changes nothing. It returns the next steps as commands; it never installs, downloads or starts
     anything.
   - `refraction_check_env({ persona?, try_login? })`: config, allowed host, dev server,
     `@playwright/test` (≥ 1.48), Chromium for Refraction's Playwright and for the project's, credentials
     set per persona (never the values), login flow status, optionally a real login through the run
     machinery; returns `ready`, ordered blockers with fixes, and `next_step`.
   - Prompts `setup` and `verify-feature` (all arguments optional), and the `prompts` capability. The
     server instructions point a new project at `init` and `check_env`. 17 tools in total.

### Docs / Infra

1. `docs/DECISIONS.md`: ADR-0028 (what `init` writes; credentials never in chat or tool results; the
   agent rule block; `check_env` as the onboarding contract).
2. `docs/ARCHITECTURE.md`: §2.2 tools and inputs as built, prompts, onboarding, the current rule text,
   `.mdc` for Cursor; status line. `docs/PROJECT_PLAN.md`: §5.1 steps 2 and 3, M1 status.
3. `README.md`: "Using Refraction in your own app" now starts from "Set up Refraction for this app"
   and the `setup` prompt, with the manual steps as a fallback; tools table.

## Verification

Run on macOS, Node 24.22.3, pnpm 12.21.0, on 2026-12-05:

1. Build: `pnpm test` builds the MCP bundle first; `node scripts/build.mjs --check` in `packages/support`
   — up to date
2. Lint/typecheck: `pnpm exec biome check .` — pass (exit 0, 126 files); `pnpm typecheck` — pass in all
   8 packages
3. Tests: `pnpm test` — **436 passed, 0 failed** in 29 files (350 before this slice). A last lint fix in
   `prompts.test.ts` came after that run; its file was re-run alone (4 passed). New:
   - `core/test/project-detect.test.ts`: each framework and its port, script ports winning, package
     managers, no `package.json`, command forms.
   - `core/test/agent-rule.test.ts`: created per target, appended to files with and without a final
     newline, idempotent, an older block replaced with the surrounding text byte for byte, CRLF, broken
     markers refused.
   - `core`: the missing-browser classification.
   - `browser/test/session.test.ts`: the snapshot after typing the password has neither credential;
     `redactSecrets` for long, overlapping and short values.
   - `runner`: `findProjectPackage` walks up and ignores `NODE_PATH`.
   - `mcp/test/init.test.ts`: a fresh project; several servers answering (nothing written); none
     answering; a disallowed host refused; no `package.json`; a second run changes nothing; a user's
     config, `.gitignore` and filled-in `.env.refraction` left intact (no value in the result); git
     ignores `.env.refraction`; the agent rule only when asked, the target rules, `.mdc`, broken markers.
   - `mcp/test/check-env.test.ts`: every blocker in order with its fix, a disallowed host, credentials
     reported as set without their values (a marker password searched for in the whole result), empty
     values, the login flow from draft to active, a missing and a too-old `@playwright/test`.
   - `mcp/test/prompts.test.ts`: both prompts listed, optional arguments, the safety rules, the step
     order, the server instructions.
   - `mcp/test/onboarding-e2e.test.ts`, through the built server on the demo app: `init` detects the dev
     server from the dev script; `check_env` lists credentials and the login flow; the test fills the env
     file; the seeded login flow is approved and recorded; `check_env` with `try_login` says `ready`; no
     output ever contains the password or the username; a second `init` changes nothing; the agent rule
     goes only into the chosen file; with the dev server down, it is the first blocker with `npm run dev`.
   - `mcp/test/e2e.test.ts`: the M0 login recording now also checks that no output contains the
     credentials.

## Breaking changes / migration

- Snapshots returned to the agent show `[redacted secret]` where the persona's username or password
  would have appeared. The recorded steps and generated specs are unchanged.
- `refraction_run` and recordings now fail with a clear message when `@playwright/test` is not installed
  in the project itself (instead of finding another copy through `NODE_PATH`).

## Follow-ups

- **Please try the `setup` prompt in a real Claude Code session on a small app of yours** and tell me where
  it was unclear or slow: the first real measurement for the 15-minute goal.
- **Plan 4b:** `refraction_explore` and the `propose-flows` prompt (decided in analysis 00007).
- Traces of runs (local evidence) still contain the values filled into fields; evidence upload (M3)
  must handle that.
- The browser check looks for the full Chromium; a `--only-shell` install is reported as missing.
- The default dev ports in detection are general knowledge; the probe decides.
