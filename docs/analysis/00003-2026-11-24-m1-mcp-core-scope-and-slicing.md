# Analysis 00003: M1 (MCP core): scope, design gaps and slicing

- **Date:** 2026-11-24
- **Status:** Reviewed
- **Type:** feature
- **Related:** ADR-0004, ADR-0005, ADR-0007, ADR-0008, ADR-0009, ADR-0017 … ADR-0019, plan 00001, analysis 00002, changelog 00003; PROJECT_PLAN §5.2 and §6 (M1); ARCHITECTURE §2.2–2.5, §3.1

## 1. Context

M0 is done: an agent can record flows through 7 MCP tools, and Refraction generates Playwright specs
that replay green 10/10. M1 is "everything in §5.2 for M1": `init`, `check_env`, `explore`, flow CRUD
and approval, record, run, the classifier, a local HTML report, guardrail layers 1–4 and the agent
rule. Its exit criteria are install → first green flow in under 15 minutes on 3 sample apps, and
**zero guardrail misses** on a destructive-action test app. The estimate is 4–6 weeks. That is too
large for one plan, and several parts depend on design choices M0 never had to make. This analysis
maps what M0 actually provides, finds the gaps, and proposes how to slice M1.

## 2. Current state

M0 gives us (see changelog 00003):

- `packages/browser` `Session`: actions by ref, locators from `normalize()`, expectations, snapshot
  settling.
- `packages/codegen`: recording → spec, login setup specs, the generated Playwright config.
- `packages/runner`: runs the project's Playwright and summarizes the JSON report.
- `packages/mcp`: 7 tools. `examples/demo-app`: a small invoices app.
- 27 tests pass; the 10/10 replay is proven on Windows and macOS.

Not built: any guardrail, `init`, `check_env`, `reset`, `explore`, flow files and lifecycle,
classifier, report, agent rule, MCP prompts.

## 3. Findings

### 3.1 The browser has no guardrails today, so M0 is unsafe on a real app

- `Session.act` performs any click, fill or press the agent asks for; there is no check before the
  action (`packages/browser/src/session.ts:112-167`).
- The only host check is on `navigate`, and it only compares with `base_url`
  (`session.ts:309-314`). A click on a link to another host is not blocked, and `base_url` itself is
  never checked against an allowlist.
- The browser context has no `route` handler (`session.ts:94-104`), so requests from the page to any
  host go out.
- The demo app proves the gap: its "Send invoice" button does `fetch('https://api.sendgrid.com/...')`
  (`examples/demo-app/src/pages/Invoices.tsx:6,28`) and its "Delete" button calls `window.confirm`
  then `DELETE /api/invoices/:id` (`Invoices.tsx:21`). With M0 code, an agent clicking "Send invoice"
  sends that request. The request is unauthenticated, so it's harmless here, but a real app would
  not be. The README already warns "don't point Refraction at a production app".
- **The demo app is already most of the "destructive-action test app"** that ADR-0009 requires. It
  needs a few more traps (an external link, a risky GET path, a form posting to `/delete`, an
  Indonesian label, a `logout` link) and a server-side ledger of the requests that actually arrived.

### 3.2 Runs bypass Refraction's browser, so run-time guardrails need a hook in the spec

- A run is plain `playwright test`: generated specs import `test` from `@playwright/test` and use
  the stock `page` fixture (`packages/codegen/src/spec.ts:99,114-122`). Nothing from
  `packages/browser` is on the run path.
- ARCHITECTURE §2.3 says guardrails apply to "explore, record, run" and that in run mode a risky
  step is allowed only if approved during recording. As built, there is nowhere to enforce that.
- The same missing hook blocks three other M1 items: evidence (a screenshot per step, console
  errors, failed or blocked requests), the classifier (needs to tell "locator not found" from
  "5xx on navigation" from "expectation failed"), and the guardrail audit log.
- Playwright supports this cleanly with a custom `test` built with `test.extend` (a fixture that
  wraps `page`, adds `context.route`, and listens to `console`, `requestfailed` and `response`).
  A single generated module (for example `tests/refraction/_refraction.ts`) could serve all
  four needs. Specs would then import `test` and `expect` from `./_refraction`. They stay plain
  Playwright and readable. _I have not prototyped this yet._

### 3.3 Flows are not persisted; the lifecycle does not exist

- A flow is passed inline to `refraction_record_start` (`packages/mcp/src/server.ts:39-53,68`) and is
  embedded in the recording file (`packages/core/src/recording.ts:53-60`). There is no
  `.refraction/flows/*.yaml`, no `status`, `priority`, `approved_risky_steps`, `source`,
  `approved_by_user_at`.
- Nothing stops an agent from recording an unapproved flow, which the lifecycle (ARCHITECTURE §2.1)
  and the invariant "only user-approved flows are recorded" require.
- `refraction_record_start` must change from `{ flow }` to `{ flow_id }` (ARCHITECTURE §2.2). That
  breaks the M0 tool, which is acceptable (version 0.0.0, no users) but touches the e2e test.
- The `yaml` package is already a dependency of `core` (used by `loadConfig`), so YAML storage
  needs no new dependency.

### 3.4 The classifier has almost nothing to work with

- `summarize()` only maps Playwright's statuses to `passed | failed | flaky | skipped` and keeps the
  first 2,000 characters of the error text (`packages/runner/src/report.ts:50-100`).
- The generated config has `retries: 0` (`spec.ts:140`), but ARCHITECTURE §2.5 says the default is 1,
  and `flaky` can only be detected with retries.
- The six classes need inputs we don't collect yet:
  `bug` (expectation failed) vs `outdated` (locator not found or ambiguous) vs `env` (server down,
  login failed, 5xx on navigation, reset failed) vs `guardrail_blocked`. An expectation on an
  element that no longer exists is ambiguous between `bug` and `outdated`; the rule in §2.5 does
  not say which wins. Step-level results (which `// step:` failed, and whether it was an action or
  an expectation) would settle most cases. Spec lines carry `// step:` comments today, not
  `test.step()` wrappers, so the JSON report has no step data. _Whether Playwright's JSON reporter
  includes steps in a usable form is unverified; to check in the plan._
- A pure function `classify(testResult, evidence) → class` in `packages/core` would be fully
  unit-testable without a browser.

### 3.5 Config is too small and silently drops unknown keys

- `ConfigSchema` has `version`, `project`, `base_url`, `personas`, `browser`
  (`packages/core/src/config.ts:19-27`). M1 needs `dev_server`, `reset_command`, `guardrails`,
  `explore` and `portal` (ARCHITECTURE §3.1).
- Zod object schemas strip unknown keys by default, so a typo such as `guardrails.allowed_host`
  would be silently ignored. For a safety setting that is the wrong failure mode; the guardrail
  section should reject unknown keys.
- ARCHITECTURE §3.1 persona entries have `login_path`, `username_env`, `password_env`; M0 replaced
  those with recorded login flows and derived env names (ADR-0018). The §3.1 example is stale.

### 3.6 Details that will bite during implementation

- **Refs and aria snapshots:** any aria snapshot invalidates refs (ADR-0019). The guardrail's
  element check must therefore read the element through its handle (`evaluate`), not through
  another snapshot, and must run inside `resolve()` before the action.
- **Explore must skip logout links** (`/logout`, `/signout`, a "Sign out" button). Following one
  ends the persona's session and makes the rest of the crawl run logged out. This isn't in the
  architecture doc's guardrail list.
- **Keyword filter false positives:** matching "pay", "send" or "close" as substrings flags "Payments"
  (a nav link) or "Sender settings". Matching whole words on buttons, submit inputs and form
  actions is much safer than matching all links. ARCHITECTURE §2.3 says "before any click".
- **`confirm()` dialogs:** explore dismisses them (§2.3 layer 4). During record and run, Playwright
  auto-dismisses dialogs unless a handler is registered, so a "Delete?" confirm silently cancels
  the delete. Replays that depend on accepting a dialog would need explicit handling. This is an
  M1 recording-semantics question.
- **Approval can't be enforced in code:** `refraction_flow_approve` is called by the agent. The
  only hard enforcement would be a client-side confirmation (MCP elicitation), whose support in
  Claude Code, Cursor and Codex I have **not verified**. Otherwise it's a rule in the agent rule
  and prompts, which ADR-0009's "enforced in code" principle does not cover.
- **Missing M0 data:** the manual demo gave no record of snapshot size (tokens). `explore` output
  size and the cost of each snapshot returned by `refraction_act` are unmeasured, and they decide
  how much the explore output must be compressed.
- **Cursor rule file:** ARCHITECTURE says `.cursor/rules/refraction.md`; I believe Cursor's
  project rules are `.mdc` files with frontmatter. _Unverified; check when writing the rule
  writer._

## 4. Options

### 4.1 How to slice M1

#### Option A: one big M1 plan

- One analysis and one plan covering everything.
- Pros: a single review.
- Cons: a 4–6 week plan is unreviewable, gives no early checkpoints, and mixes safety-critical code
  with convenience features.
- Effort / risk: L / high

#### Option B: five ordered slices, each with its own plan (recommended)

1. **Guardrails.** Config schema (`guardrails`, `explore`, strict), a pure guardrail engine in
   `packages/core` (host allowlist, network blocklist, action filter, limits, decision log),
   enforcement in `Session` (layers 1–4 at record time), and the destructive-action test app with
   a server-side ledger. Exit: zero side effects on the ledger.
2. **Flow model and lifecycle.** `.refraction/flows/*.yaml`, status transitions, `flow_save`,
   `flow_list`, `flow_get`, `flow_approve`, `flow_delete`, `record_start` by `flow_id`, the
   recording split from the flow, `approved_risky_steps`.
3. **Run path.** The generated `_refraction` fixture (run-time network guardrails, evidence,
   audit log), `test.step()` wrappers, retries, `reset_command`, the pure classifier, `run_get`,
   the local HTML report.
4. **Onboarding and exploration.** `init` (framework and dev-server detection, config, gitignore,
   `.env.refraction`), `check_env`, `reset`, `explore`, MCP prompts, and the agent-rule writer.
5. **Exit validation.** Three sample apps, the timed install-to-green run, and the destructive-app
   suite as a gate. Fixes found there.

- Pros: safety first; each slice is reviewable and shippable; later slices build on the earlier
  ones' types (flows before classifier, because results map to flow ids).
- Cons: five plan pauses. Until slice 3, runs have no network-level guardrail (documented in the
  README until then).
- Effort / risk: L overall, M per slice / medium

#### Option C: onboarding first (`init`, `explore`), guardrails later

- Pros: gets to a demo-able "install → first flow" experience earlier.
- Cons: explore and init would run an unguarded browser on real apps; the explore guarantee
  "never performs risky actions" can't be met without the engine. Rejected on safety grounds.
- Effort / risk: L / high

### 4.2 Run-time guardrail enforcement (decides slice 3)

#### Option R1: generated fixture, network layer only

- The fixture blocks hosts and risky HTTP at the request level (`context.route`) and logs them.
  Actions are not re-checked at run time.
- Pros: simple, no change to spec lines, and the audit log and evidence come with it.
- Cons: a drifted locator (the "Save" button becomes "Delete") would still click; only its request
  is blocked, and only if the request matches a risky pattern.

#### Option R2: fixture plus a per-action check (recommended)

- Codegen emits each risky-capable action as `await guarded(step, locator).click()`, or the
  fixture wraps `page` so every click and submit goes through the same action filter as record
  mode. Steps approved during recording are allowlisted by step id.
- Pros: matches ARCHITECTURE §2.3 run mode exactly and catches drift.
- Cons: spec lines are less plain, and it costs an element lookup before each click. Wrapping
  `page` may not cover every call path (for example `locator.press('Enter')` on a form field).
- Effort / risk: M / medium

#### Option R3: record-time only; accept drift risk

- Pros: no change to specs.
- Cons: breaks the architecture promise for run mode and the "zero incidents" metric.
  Not recommended.

### 4.3 Local HTML report

#### Option H1: Playwright's built-in HTML reporter

- Pros: no code; includes traces.
- Cons: not classification-aware, needs a local server to view, no guardrail log, not what the
  plain-language user sees.

#### Option H2: own single-file HTML (recommended)

- A static file built from the run result: classes, plain-language step list, screenshots,
  guardrail log, and the command for the Playwright trace viewer.
- Pros: shows what Refraction knows; shareable as a file; the same data later feeds the portal.
- Cons: some UI work. Keep it minimal in M1.
- Effort / risk: M / low

### 4.4 Explore depth

- **E1 (recommended):** same-origin link crawl plus an inventory of each page's forms, fields and
  buttons from its snapshot, flagging risky controls. It never clicks buttons or submits forms.
  Skips logout and risky GET paths.
- **E2:** also open non-risky UI (menus, tabs, modals). Pros: finds more. Cons: harder to prove
  safe, and bigger output. Defer to M2 unless E1 turns out too shallow.

## 5. Recommendation

- **Slicing: Option B**, in the order guardrails → flow model → run path → onboarding and explore →
  exit validation. Each slice gets its own plan; a slice gets its own short analysis only when it
  opens a design question this document doesn't settle (most likely slice 3).
- **Run-time guardrails: R2**, with the generated `_refraction` fixture as the single integration
  point for guardrails, evidence and classifier inputs. Prototype it first inside slice 3
  before committing to the spec shape.
- **Report: H2**, minimal. **Explore: E1.**
- Decisions that should become ADRs when their slice starts:
  1. Generated test fixture as the run-path integration point (refines ADR-0005 and ADR-0009).
  2. Flow YAML as the source of truth, recordings reference it by id, and the lifecycle rules.
  3. How approval is enforced (elicitation or a documented agent rule).
  4. Classifier contract: inputs and the bug vs outdated tie-break.
- Fix `ARCHITECTURE` §3.1 (stale persona keys) and §2.3 (logout skip, keyword scope) in the slice
  that touches them, with the `update-core-docs` skill.

## 6. Impact

- **MCP and packages:** all of them. `core` gets the guardrail engine, classifier and full config
  and flow schemas; `browser` gets enforcement and explore; `codegen` gets the fixture and
  `test.step`; `runner` gets retries, evidence and the report; `mcp` goes from 7 to about 18 tools
  plus prompts. `record_start` changes (breaking, internal).
- **API and web:** none in M1.
- **Security:** M1 is where the "zero guardrail incidents" promise becomes real. Until slice 1
  lands, M0 must only be used on throwaway local apps (README says so).
- **Performance:** snapshot size and explore output size are unmeasured; measure in slice 1 or 4.
- **Docs:** the core docs need updates per slice: ARCHITECTURE §2.2, §2.3, §2.5, §3.1, then
  PROJECT_PLAN §6.

## 7. Open questions

1. **Slicing:** do you agree with the five slices and this order? Should each slice have its own
   short analysis, or only a plan (with an analysis only when something new comes up)?
2. **Run-time guard:** R2 (re-check every action in generated specs) or R1 (network only)? R2 makes
   specs a bit less plain; R1 leaves drifted-locator clicks unchecked.
3. **Approval:** is it acceptable that `flow_approve` relies on the agent rule and the tool text
   (plus elicitation if a host supports it, to be verified), instead of a hard code check?
4. **Keyword scope:** apply the risky-keyword filter to buttons, submit inputs and form actions
   only, treating links as navigation (checked only against risky URL paths)? This avoids false
   positives such as a "Payments" nav link.
5. **Dialogs:** during record and run, should a `confirm()` be auto-dismissed (today's Playwright
   default, which silently cancels deletes) or surfaced to the agent as a risky step that needs
   approval?
6. **Third sample app:** Next.js and Vite + React are decided; which third (Laravel/Blade, Django,
   SvelteKit; PROJECT_PLAN §7.3)? It affects slice 5 only.
7. **Measuring:** may I measure snapshot token sizes on the demo app now (a few minutes) so
   slice 3 and 4 plans have real numbers? The manual demo didn't record them.
8. **Retries:** default `retries: 1` for flaky detection, as in ARCHITECTURE §2.5, even though a
   failing flow then runs twice?

## 8. Discussion outcomes

Reviewed 2026-11-24. The user accepted the recommendation as written: "lets do as your recommendation".

**Decided by the user's acceptance**

1. **Slicing (Q1):** Option B, five slices in this order: guardrails → flow model → run path →
   onboarding and explore → exit validation. One plan per slice; a short analysis only when a
   slice opens a design question this document doesn't settle.
2. **Run-time guard (Q2):** R2, with the generated `_refraction` fixture as the integration point
   (prototype first in slice 3).
3. **Approval (Q3):** `flow_approve` relies on the agent rule and tool text (plus elicitation where
   a host supports it, to be verified in slice 2).
4. **Keyword scope (Q4):** the risky-keyword filter applies to buttons, submit inputs, form
   actions and Enter-to-submit; links are checked only against risky URL paths.
5. **Report (§4.3):** H2, a minimal own single-file HTML report. **Explore (§4.4):** E1.

**Defaults taken by me where the user gave no explicit answer** (change them at plan review)

6. **Dialogs (Q5):** `confirm()` and other dialogs are always dismissed and reported to the agent
   in slices 1–3; accepting a dialog as a recorded, user-approved step is deferred to slice 3
   (codegen needs a recorded `dialog: accept`).
7. **Third sample app (Q6):** deferred to slice 5.
8. **Retries (Q8):** default `retries: 1`, decided in slice 3.

**Measured (Q7)**, demo app, `ariaSnapshot({ mode: 'ai' })` after the page rendered, tokens
estimated as characters ÷ 4: `/login` 306 chars (~77 tokens), `/invoices` 1,691 chars (~423 tokens),
`/invoices/new` 1,010 chars (~253 tokens). The demo app is tiny; a real app page will be much
larger, so `explore` output and per-action snapshots still need a size budget (slice 4). An
unrendered page gives ~30 chars: always snapshot after `settle()`.
