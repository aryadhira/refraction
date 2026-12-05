# Analysis 00007: M1 slice 4: onboarding (`init`, `check_env`, agent rule, prompts) and `explore`

- **Date:** 2026-11-25
- **Status:** Reviewed
- **Type:** feature
- **Related:** ADR-0004, ADR-0006, ADR-0007, ADR-0018, ADR-0021, ADR-0027, analysis 00003 (slice 4), analysis 00004 (login flows); PROJECT_PLAN §3 goal 1, §5.1, §7 (open questions 2, 3, 5); ARCHITECTURE §2.2

## 1. Context

Everything M1 has built so far assumes a project that someone set up by hand: a `config.yaml`, a
`.env.refraction`, `@playwright/test` installed, browsers downloaded, a login flow recorded and
approved. PROJECT_PLAN goal 1 is "install to first passing flow in under 15 minutes", and the user
journey (§5.1) starts with `init`, `check_env` and `explore`. Slice 4 is the first thing a new user
touches, so it has to be small to use, safe by default, and honest about what it can't do. It also
carries the one mechanism that keeps the product in use after day one: the **agent rule** that makes
the coding agent re-run flows after every feature (ADR-0006).

## 2. Current state

- No `init`, `check_env`, `explore`, MCP prompts or agent rule writer exist. Setup is a README
  section ("Using Refraction in your own app (early)": create the config, the env file, install
  Playwright, register the server).
- `@playwright/test` is resolved from the **user's project** for runs (`resolvePlaywrightCli` throws
  a raw `MODULE_NOT_FOUND` if it is missing); recording uses the `playwright` package that comes with
  Refraction. Both need a downloaded Chromium, and a different version of each means a different
  browser revision.
- The pieces `init` must connect already exist: strict config schema, flow files with the draft and
  approval lifecycle, the persona login convention (`_login.<persona>` and
  `REFRACTION_<PERSONA>_USERNAME` / `_PASSWORD`), `reset_command`, guardrails, runs and reports.
- ARCHITECTURE §2.2 sketches the tools (`init(base_url?, add_agent_rule)`, `check_env(persona?)`,
  `explore(persona, start_path?, max_pages)`) and three prompts; §2.2 also gives the rule text and
  says its Cursor file is `.cursor/rules/refraction.md`.

## 3. Findings

### 3.1 Facts checked

- **MCP prompts:** `McpServer.registerPrompt(name, config, handler)` exists in the installed SDK
  (2.4.0). Claude Code exposes server prompts as slash commands (`/mcp__<server>__<prompt>`);
  secondary sources disagree on how they are displayed and I found no authoritative description of
  how arguments are passed, so every prompt argument must be optional.
  ([guide](https://pub.towardsai.net/mcp-prompts-in-claude-code-a-simple-guide-for-developers-2b7a8063f616))
- **Cursor rules:** project rules are `.mdc` files in `.cursor/rules/` with `description`, `globs` and
  `alwaysApply` frontmatter; a plain `.md` there is ignored (secondary sources, not Cursor's own docs).
  ARCHITECTURE §2.2's `.cursor/rules/refraction.md` is wrong. ([DataCamp](https://www.datacamp.com/tutorial/cursor-rules))
- **Page summaries for `explore`:** I prototyped a DOM-based summary (title, headings, links, buttons,
  forms with fields, tables with column names) on the demo app and measured it: 97 and 104 tokens per
  page (characters ÷ 4), against 253 and 423 tokens for the aria snapshots of the same pages
  (analysis 00003). Two things showed up: the layout (nav links, "Sign out") repeats on every page,
  and the label of a `<select>` includes all its options ("CustomerChoose a customerAcme Corp…"), so
  labels must use their own text only. Real apps will be larger; the output needs a budget.
- **Playwright versions:** the specs and the support file use `routeWebSocket` (Playwright 1.48),
  `context.on('weberror')` and `testInfo.repeatEachIndex`; the exact minimum is to be checked in the
  plan. Recording uses Refraction's own `playwright` 1.65.1.

### 3.2 What `init` may and may not do

- It writes into the user's repo, so it must be conservative: create, never overwrite; append, never
  rewrite. Everything it writes is reversible with git.
- **Credentials must never pass through the agent.** If `init` or a prompt asked the user to type a
  password into the chat, it would go to the model provider and into transcripts. ADR-0007 keeps them
  in `.env.refraction`, so the design has to make the user fill that file themselves and let
  `check_env` verify that the variables are set, never print their values.
- It must not install dependencies, download browsers or start the dev server on its own: that edits
  `package.json` and the lockfile, downloads hundreds of MB, or runs a long-lived process. The host
  agent can do those things with the user's permission prompt; Refraction should say exactly which
  command and why. (PROJECT_PLAN §7 Q2 already recommends detect-only for the dev server in M1.)
- **Framework detection** is a heuristic over `package.json` (dependencies and scripts) with the
  usual default ports (Next.js and Create React App 3000, Vite and SvelteKit 5173, Astro 4321,
  Angular 4200: from general knowledge, to be verified in the plan). The reliable signal is a probe:
  which candidate port answers. An app without a `package.json` (Laravel, Django) works if the user
  gives `base_url`.
- The login flow is the first thing every user has to approve and record. `init` can seed
  `_login.<persona>` as **drafts** with generic steps, so the first approval is one short text per
  persona instead of the agent inventing one.

### 3.3 `check_env` is where onboarding fails or succeeds

The failure modes a new user will hit, in the order they will hit them: dev server not running,
`@playwright/test` missing, browser not downloaded, **Playwright version skew** (recording uses
Refraction's version, runs use the project's, so one of them may have no browser installed even though
the other works), credentials not filled in, login flow not approved or recorded, login failing.
Today each of these surfaces as a raw error from deep inside a run. One tool that checks them all,
in that order, and returns a plain list of blockers with the exact fix for each, is most of the value
of slice 4. A missing-browser error (`Executable doesn't exist`) should also be `env` in the
classifier, with the fix in the reason.

### 3.4 The agent rule

- It is the retention mechanism (ADR-0006): without it, flows are run when someone remembers.
- It lives in a file the user owns (`CLAUDE.md`, `AGENTS.md`, `.cursor/rules/*.mdc`), so Refraction may
  only manage a clearly marked block inside it, and update it in place later.
- It is read in every session, so it must be short. The text in ARCHITECTURE §2.2 predates the
  classes, approvals and reports; it needs updating.

### 3.5 `explore`

- A link crawl plus an inventory of each page (E1, decided in analysis 00003) is safe by
  construction: only GET navigations to links, nothing clicked, nothing submitted. The guard engine
  already returns `skipped` for risky elements in explore mode.
- It must skip logout links (following one ends the session and the rest of the crawl runs logged
  out), risky GET paths, other hosts, downloads, `mailto:` and `tel:`.
- Dynamic routes (`/invoices/1`, `/invoices/2`, …) would exhaust the page limit; routes need to be
  collapsed by template (numeric and UUID segments) with a couple of samples each.
- Limits already exist in the config (`explore.max_pages` 30, `max_depth` 4, `max_seconds` 300).
- The output must be small enough to be useful to a model: a compact site map in the tool result, and
  the full data in a file in the project (gitignored) the agent can read if it wants more.
- It sees only `a[href]` links: an app whose navigation is buttons and client-side routing will show
  fewer pages. That is a known limit of E1.

### 3.6 Size of the slice

Onboarding (init, check_env, rule, prompts, login drafts) and exploration (a crawler with its own
safety and output budget) are independent in code and in risk. Together they are larger than any
previous slice.

## 4. Options

### 4.1 Slicing

- **A: one plan.** Simplest bookkeeping; a very large plan and one long review.
- **B: two plans (recommended).** **4a, onboarding:** `init`, `check_env`, the agent rule writer, the
  prompts `setup` and `verify-feature`, the missing-browser classification. **4b, explore:** the
  crawler, `refraction_explore`, the `propose-flows` prompt. 4a is what a new user needs first;
  4b is what makes flow proposals good.

### 4.2 What `init` does

- **I1: detect, write, report (recommended).** Detect framework, package manager and dev URL; write
  `config.yaml`, a `.env.refraction` skeleton (empty values), `.gitignore` entries, the login flow
  drafts; optionally the agent rule; return what it did and what the user still has to do. No installs,
  no downloads, no dev server.
- **I2:** also install `@playwright/test` and the browser. Fewer steps, but it edits `package.json` and
  downloads code without the user seeing a permission prompt for it.
- **I3:** only report, write nothing. Safest, but then setup is as manual as today.

### 4.3 The agent rule

- **R1: a marked block in an existing file the user chooses (recommended).** Targets `CLAUDE.md`,
  `AGENTS.md` or `.cursor/rules/refraction.mdc` (with `alwaysApply: true`); written only when the user
  asked and named a target (or the file already exists); the block is
  `<!-- refraction:start v1 --> … <!-- refraction:end -->`, replaced in place on re-run; nothing
  outside the markers is touched.
- **R2:** always create all three files. Pollutes repos with files for tools the user doesn't use.

### 4.4 `check_env` and logging in

- **C1: report only (recommended default); `try_login: true` actually signs in.** A login performs a
  real login event on the dev app, so it is opt-in and uses the recorded login flow.
- **C2:** always try the login when its flow is active. More information, with an unrequested side effect.

### 4.5 Login flows at onboarding

- **L1: `init` seeds drafts, the `setup` prompt asks the user once and approves each persona
  (recommended).** The generic steps are short; with a host that can ask, each approval is a short
  prompt.
- **L2: auto-approve seeded login flows.** Fastest, but the user never saw what happens with their
  credentials, which breaks ADR-0021.
- **L3: one approval for all login flows.** Needs a batch form of `flow_approve`; each flow still gets
  its own hash. A later improvement if the prompts feel repetitive.

## 5. Recommendation

- **4.1 B:** two plans, 4a then 4b. This analysis settles both; 4b gets its own short plan with
  details (template collapse, output budget).
- **I1, R1, C1, L1.** Concretely for 4a:
  - `refraction_init({ base_url?, personas?, add_agent_rule?, agent_rule_target? })`. Idempotent:
    existing files are never overwritten; it reports what already existed.
  - `refraction_check_env({ persona?, try_login? })`: dev server, `@playwright/test` and its version,
    browsers for both Playwright copies, credentials present (names only, never values), login flow
    status per persona, guardrail summary with warnings, `reset_command` present, flows by status.
    It returns `ready` and an ordered list of blockers, each with the exact fix.
  - The agent rule writer with the marker block, an updated rule text, and `.mdc` for Cursor.
  - Prompts `setup` and `verify-feature` (4a) and `propose-flows` (4b), with only optional
    arguments. They carry the safety rules: the user types credentials into `.env.refraction`, the agent
    never asks for or types them; the agent never approves on the user's behalf; a guardrail block is
    final.
  - A classifier rule: a missing browser executable is `env`, with `npx playwright install chromium`.
  - Correct ARCHITECTURE §2.2 (`.mdc`, the rule text, the tool inputs).
- **Dev server:** detect only. `check_env` says how to start it (the `dev` script it found) and waits.
- **Explore (4b):** E1 with a DOM-based summary, a compact site map in the result and the full data in
  `.refraction/explore/latest.json`, route templates collapsed, layout elements listed once, the
  `explore` limits from the config, logout and risky GET paths skipped.
- ADRs when the plans are approved: the init write policy and the rule block (4a); the explore
  contract and its safety rules (4b).

## 6. Impact

- **`packages/core`:** project detection helpers (pure), the agent rule text and block logic (pure),
  one classifier rule.
- **`packages/mcp`:** `refraction_init`, `refraction_check_env`, prompts, instructions; (4b)
  `refraction_explore`. 18 tools in total after 4b.
- **`packages/browser` (4b):** an explorer built on the guarded session, with a public `settle()`.
- **Repo files written by Refraction:** `.refraction/config.yaml`, `.env.refraction`, `.gitignore`
  lines, `.refraction/flows/_login.<persona>.yaml`, and (on request) one agent rule file.
- **Docs:** README (the "own app" section becomes "run init"), ARCHITECTURE §2.2, ADRs.
- **Security:** a tool that writes into the repo and edits an instruction file the agent obeys. The
  rule block is plain text from Refraction, never from tool input, and always marked.

## 7. Open questions

1. **Slicing:** two plans, 4a (onboarding) and 4b (explore)?
2. **`init` (I1):** detect and write the config, an empty `.env.refraction`, `.gitignore` lines and the
   login flow drafts, but never install packages, download browsers or start the dev server. OK?
3. **Credentials:** the user fills `.env.refraction` themselves, never in chat; `check_env` only
   reports whether each variable is set. OK?
4. **Agent rule (R1):** a marked block in `CLAUDE.md`, `AGENTS.md` or `.cursor/rules/refraction.mdc`,
   written only when the user asks and names a target (or the file exists), never touching anything
   outside the markers. OK?
5. **Dev server:** detect only for M1; `check_env` tells how to start it. OK?
6. **`check_env` login (C1):** `try_login` is opt-in, not automatic?
7. **Login flows (L1):** `init` seeds drafts, one approval per persona (batch approval can come
   later)?
8. **Prompts:** `setup`, `verify-feature` and (4b) `propose-flows`, with only optional arguments?
9. **Browsers:** `check_env` checks the browser for both Playwright copies, and a missing browser is
   classified `env`?
10. **Explore direction (E1):** compact site map plus a full file, templates collapsed, layout listed
    once, logout and risky GET paths skipped. OK to settle the details in plan 4b?

## 8. Discussion outcomes

Reviewed 2026-12-05. The user accepted every recommendation: "as recommended".

1. **Slicing (Q1):** two plans. 4a is onboarding (`init`, `check_env`, the agent rule writer, the
   `setup` and `verify-feature` prompts, the missing-browser classification): plan 00006. 4b is
   `explore` and the `propose-flows` prompt: a later plan.
2. **`init` (Q2, I1):** detects and writes the config, an empty `.env.refraction`, `.gitignore` lines and
   the login flow drafts; never installs packages, downloads browsers or starts the dev server, and
   says which command to run instead.
3. **Credentials (Q3):** the user fills `.env.refraction` themselves, never in chat; `check_env` only
   reports whether each variable is set.
4. **Agent rule (Q4, R1):** a marked block in `CLAUDE.md`, `AGENTS.md` or
   `.cursor/rules/refraction.mdc`, written only when the user asks and a target is named (or the file
   already exists); nothing outside the markers is touched.
5. **Dev server (Q5):** detect only in M1; `check_env` says how to start it.
6. **`check_env` login (Q6, C1):** `try_login` is opt-in.
7. **Login flows (Q7, L1):** `init` seeds drafts; one approval per persona.
8. **Prompts (Q8):** `setup`, `verify-feature` and (4b) `propose-flows`, all arguments optional.
9. **Browsers (Q9):** `check_env` checks the browser of both Playwright copies; a missing browser is
   classified `env`.
10. **Explore (Q10, E1):** compact site map plus a full file, templates collapsed, layout listed once,
    logout and risky GET paths skipped; details in plan 4b.
