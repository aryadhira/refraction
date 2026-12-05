# Refraction — Architecture

> Source of truth for components, data flow, formats, data model and tech stack. Read at the start
> of every session. Status: **M0 implemented** (record → codegen → replay). **M1 slices 1 to 4
> implemented:** guardrails in record, run and explore mode (§2.3), flow files with approval (§2.1,
> §2.2), a guarded, classified run path with reset, a report and retention (§2.5), and onboarding and
> exploration (`init`, `check_env`, `explore`, prompts, the agent rule; §2.2). The rest of this
> document is designed but not yet built (healing, sync, API, web).

## 1. Overview

```mermaid
flowchart TB
  subgraph local["User's machine"]
    agent["Coding agent<br/>(Claude Code / Cursor / Codex)<br/>LLM reasoning happens here"]
    subgraph mcp["Refraction MCP server (packages/mcp)"]
      tools["Tools layer"]
      guard["Guardrail engine"]
      browser["Guarded browser (Playwright)"]
      rec["Recorder + codegen"]
      run["Runner + classifier"]
      report["Local HTML report + sync client"]
    end
    repo[("repo/.refraction/<br/>repo/tests/refraction/")]
    app["App dev server<br/>localhost:3000"]
  end
  subgraph cloud["Refraction cloud"]
    api["API (apps/api, Hono)"]
    web["Portal SPA (apps/web)"]
    db[("Postgres")]
    store[("Object storage (R2)")]
  end
  agent <-- "MCP (stdio)" --> tools
  tools --> guard --> browser --> app
  browser --> rec --> repo
  run --> repo
  run --> app
  report -- "HTTPS, opt-in, API key" --> api
  web --> api
  api --> db
  api --> store
```

**Key principles**

- **Two kinds of work, kept apart.** The AI part (exploring, proposing flows, choosing actions while
  recording) happens in the host coding agent (ADR-0004). The deterministic part (codegen, running,
  classifying, reporting) happens in Refraction's code (ADR-0005).
- **No LLM on the run path.** A run is `playwright test` plus Refraction's classifier. Same input,
  same result.
- **The repo is the source of truth.** Flows (YAML) and specs (TS) are committed to the user's repo.
  The portal is a mirror plus history, never the only copy.
- **Credentials and evidence are local by default** (ADR-0007, ADR-0010).
- **Local only:** the browser runs on the user's machine against the dev server. The cloud never
  reaches the user's app (ADR-0006).

## 2. Components

### 2.1 Domain concepts

| Concept       | Definition                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Project**   | One app (one repo) set up with Refraction.                                                                                            |
| **Persona**   | A named test user with a role (e.g. `admin`, `member`, `new_user`). Credentials live locally only (ADR-0007).                         |
| **Flow**      | A user journey: persona + ordered steps + expected outcomes, in plain language. The source of truth, reviewed by the user (ADR-0008). |
| **Step**      | One user action (navigate, click, fill, select, upload, wait) with optional **expectations**.                                         |
| **Recording** | The agent performs a flow in Refraction's guarded browser; Refraction captures each action with a robust locator.                     |
| **Spec**      | The Playwright test file **generated deterministically** from a recording (ADR-0005).                                                 |
| **Run**       | Executing one or more specs. Produces results, evidence and a report.                                                                 |
| **Evidence**  | A screenshot for each step, plus a trace and video for failures, console errors, failed or blocked requests.                          |
| **Guardrail** | A rule enforced by Refraction's browser and network layer that blocks unsafe actions (ADR-0009).                                      |

**Flow lifecycle**

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> approved: user confirms (host prompt or chat)
  approved --> active: agent records it, spec replays green
  active --> stale: a run finds a broken locator (run path, later slice)
  stale --> active: re-recorded, replay green (the approval still matches)
  approved --> draft: steps or expectations edited
  active --> draft: steps or expectations edited
  stale --> draft: steps or expectations edited
```

- Only `approved`, `active` and `stale` flows can be recorded, and only while their **approval
  matches their current content**; only `active` flows run in the regression suite. A replay that
  fails leaves the flow `approved`, not `active`.
- Approval stores a hash of the persona, kind, preconditions and steps with expectations (ADR-0021).
  The status that counts is computed on every read: a flow whose approval doesn't match its content,
  however it was edited (the agent, the user, an editor), is a `draft` and says why. Renaming it or
  changing its priority or description needs no new approval.
- `status` and `approval` are never accepted from tool input; only Refraction writes them.
- Steps where the user allows a risky action are listed in `approval.approved_risky_steps` (§2.3).

### 2.2 MCP server (`packages/mcp`)

**Distribution:** the public npm package `@<scope>/refraction` (the owner's npm scope, filled in at
the first publish; see ADR-0030), published from M1 slice 5. Users register it with one line, no
clone: `claude mcp add refraction -- npx -y @<scope>/refraction`. The package is the `packages/mcp`
bundle (internal `@refraction/*` packages bundled, npm dependencies external). Stdio transport. It
never downloads browsers itself: `refraction_check_env` gives the `playwright install chromium`
command to run (ADR-0028). Launch hosts: Claude Code, Cursor, Codex (Windsurf and VS Code
best-effort).

Each tool returns structured JSON plus a short `next_step` hint. Each description says when to use it.

**Setup**

| Tool                   | Purpose                                    | Key inputs                          | Output                                                               |
| ---------------------- | ------------------------------------------ | ----------------------------------- | -------------------------------------------------------------------- |
| `refraction_init`      | Set up the project: detect, then create or append files (never overwrite, install or start anything) | `base_url?`, `personas?`, `add_agent_rule?`, `agent_rule_target?` | Detected project, `base_url`, files and what happened to each, next steps (or `needs_input`)                        |
| `refraction_check_env` | Check everything needed to record and run, in order | `persona?`, `try_login?`            | `ready`, ordered blockers with fixes, checks, credentials set or not per persona (never values), login result; guardrail config summary |
| `refraction_reset`     | Run the project's `reset_command` now (it also runs before every run and recording) | none: the command comes from the config only | Command, exit status and the end of its output |

**Exploration**

| Tool                  | Purpose                                    | Key inputs                                         | Output                                                                                                 |
| --------------------- | ------------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `refraction_explore`  | Crawl the running app, GET only, never acting (ADR-0029) | `persona?`, `start_path?`, `max_pages?` (lowers `explore.max_pages`) | Compact site map: routes (title, heading, forms as field labels, buttons, risky controls with reason, tables, `more_like_this`), layout, skipped links with reasons, stop reason; full data in `.refraction/explore/latest.json` |
| `refraction_snapshot` | Accessibility snapshot of the current page | none                                               | Element tree with stable `ref`s for actions                                                            |

**Flows**

| Tool                      | Purpose                                   | Key inputs                         | Output                                     |
| ------------------------- | ----------------------------------------- | ---------------------------------- | ------------------------------------------ |
| `refraction_flow_save`    | Create or update a flow as a draft (schema-checked; status and approval can't be set) | flow object | Flow id, status, whether the content changed |
| `refraction_flow_list`    | List flows                                | `status?`, `persona?`              | Flows with status                          |
| `refraction_flow_get`     | Get one flow                              | `flow_id`                          | Full flow                                  |
| `refraction_flow_approve` | Ask the **user** to approve (host prompt, or a two-step chat confirmation with a one-time token) | `flow_id`, `approved_risky_steps?`, `confirmation?` | Approved or declined, or the text to show the user |
| `refraction_flow_delete`  | Delete a flow and the recording and spec generated for it | `flow_id`                  | Files removed                              |

**Recording**

| Tool                       | Purpose                                                 | Key inputs                                                                                                    | Output                                          |
| -------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `refraction_record_start`  | Start recording an approved flow; log in as its persona | `flow_id`                                                                                                     | Session id, first snapshot                      |
| `refraction_act`           | Perform one action in the guarded browser               | `action` (navigate, click, fill, select, check, upload, press, wait_for), `ref` or `url`, `value?`, `step_id` | Result, new snapshot, guardrail decision        |
| `refraction_expect`        | Record an expectation                                   | `kind` (visible, text, url, count, value, toast/alert), `ref?`, `expected`, `step_id`                         | Pass/fail now, recorded                         |
| `refraction_record_finish` | End recording, generate the spec, replay it once        | `session_id`                                                                                                  | Spec path, verification result, flow → `active` |
| `refraction_record_abort`  | Abort recording                                         | `session_id`                                                                                                  | ok                                              |

**Running and maintenance**

| Tool                 | Purpose                                    | Key inputs                                                          | Output                                                                    |
| -------------------- | ------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `refraction_run`     | Run active flows                           | `flow_ids?` (default all active), `persona?`, `retries` (default 1) | Run id, per-flow result with classification, failure details, report path |
| `refraction_run_get` | Details of a past local run                | `run_id`                                                            | Full result plus evidence paths                                           |
| `refraction_heal`    | Propose a locator fix for `outdated` flows | `run_id`, `flow_id`                                                 | Proposed diff; applied only after confirmation                            |
| `refraction_report`  | The local HTML report of a run (latest by default); never opens a browser | `run_id?`                                                           | File path and `file://` link                                              |
| `refraction_sync`    | Upload a run to the portal (opt-in)        | `run_id`, `include_evidence: bool`                                  | Portal URL                                                                |

**MCP prompts** (all arguments optional; Claude Code lists them as slash commands): `setup` (guided
onboarding: test users, credentials filled in by the user, `check_env`, approving and recording each
login, the agent rule), `verify-feature` (after a change: run the affected flows and act on each class),
and `propose-flows` (explore, read the code, save draft flows with expectations from the code and
the user's intent, approve only what the user confirms).

**Onboarding (ADR-0028).** `refraction_init` detects the framework, package manager and dev script
from `package.json` and probes which candidate URL answers. It writes, only in the project and only by
creating or appending: `.refraction/config.yaml` (commented), `.gitignore` lines (before the env file
exists), `.env.refraction` with empty values, and a draft `_login.<persona>` flow per persona. It never
installs, downloads or starts anything; it returns the commands. `refraction_check_env` then lists
what is missing in order (config, allowed host, dev server, `@playwright/test` ≥ 1.48 found in the
project's own `node_modules`, Chromium for both Playwright copies, credentials set per persona, login
flow status, optionally a real login). **Credentials never pass through the agent:** the user fills
`.env.refraction`, tools report only whether a variable is set, and the session redacts the persona's
username and password from every snapshot and error message (Playwright's AI snapshot shows field
values).

**Agent rule** (written by `init` only when asked, into `CLAUDE.md`, `AGENTS.md` or
`.cursor/rules/refraction.mdc` with `alwaysApply: true`; ADR-0006, ADR-0028). It lives between
`<!-- refraction:start v1 -->` and `<!-- refraction:end -->`, is replaced in place when its version
changes, and nothing outside the markers is touched:

```md
## Refraction (UI tests)

- After you implement or change a user-facing feature, run `refraction_run` for the affected flows (all active flows if unsure) before you tell the user you are done.
- Follow each flow's `next_step`: `bug` → fix the app and run again; `outdated` → record the flow again; `env` → tell the user; `guardrail_blocked` → ask the user. Never change a flow's expectations to make it pass without asking.
- Never call `refraction_flow_approve` without the user's explicit confirmation. Never ask for or type passwords: the user fills in `.env.refraction`.
- When you add a user-facing feature, propose a flow for it with `refraction_flow_save` and show it to the user.
```

### 2.3 Guardrail engine (`packages/core`, enforced in `packages/browser`)

Applies to everything in Refraction's own browser. Enforced in code; the agent cannot override it,
only the user via config (ADR-0009, scope in ADR-0020). **Status:** layers 1 to 4 are enforced in
record mode (`Session`), in run mode (the generated support file, §2.5) and in explore mode
(`refraction_explore`, ADR-0029).
The engine itself is pure (`packages/core/src/guardrails/`): it decides, the session enforces.

**Layer 1: host allowlist.** Allowed by default: `localhost`, `127.0.0.1`, `::1`, `*.localhost`,
`*.local`, `*.test`, plus `guardrails.allowed_hosts` (exact hosts or `*.suffix`; a warning if an
added host looks like a public site). `base_url` on any other host is refused when the session
starts. A navigation of any frame (popups included) to another host is aborted, and a link to
another host is refused before it is clicked.

**Layer 2: network.** Applied to every request through `context.route`:

- Requests to the seed blocklist are aborted for every method: Stripe, PayPal, Midtrans, Xendit,
  SendGrid, Mailgun, Postmark, Resend, AWS SES, Twilio, Vonage, Firebase Cloud Messaging, OneSignal
  (extend `BLOCKED_PROVIDERS`).
- Any request that is not GET, HEAD or OPTIONS to a host that is not allowed is aborted, so an
  unknown provider or webhook can't be reached. GETs to other hosts pass (fonts, CDNs).
- WebSockets to hosts that are not allowed are closed. Service workers are blocked so they can't
  bypass routing.
- `guardrails.network_allow` exempts a host from these host rules.

**Layer 3: action filter.** Before a click or an Enter keypress, the element is described from the
DOM (tag, type, role, text, `aria-label`, `title`, `name`, `id`, form action, `href`) plus the
normalized locator, which already carries the role and accessible name. It is never described
through an aria snapshot, which would invalidate the agent's refs (ADR-0019). Then:

- **Buttons, submit and button inputs, menu items, anything that submits a form** are checked against
  the risky keywords, matched as whole words with plural and "-ing" forms (English and Indonesian:
  delete, remove, destroy, drop, purge, deactivate, close account, cancel subscription, unsubscribe,
  pay, checkout, purchase, buy, place order, transfer, withdraw, send, invite, publish, reset all,
  hapus, bayar, beli, kirim, undang, terbitkan, nonaktifkan, tutup akun, batalkan langganan, berhenti
  berlangganan, tarik dana; add more with `guardrails.extra_risky_keywords`), and the form action path
  is checked against the risky paths.
- **Enter in a field** is judged as submitting that field's form (its submit label and action path).
- **Links** are checked only by host and risky URL path, never by their text, so a "Payments" nav link
  passes.
- **Navigating** (`navigate`) to a risky path is refused.
- **Risky HTTP** at the network level, on any host: `DELETE`, or a non-GET to a risky path
  (`delete`, `destroy`, `remove`, `purge`, `pay`, `payment(s)`, `checkout`, `purchase`, `transfer`,
  `withdraw`, `unsubscribe` as a path segment).

| Mode    | Risky action                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Explore | Nothing is ever clicked: the crawl only follows found links. Risky controls are listed with the reason; logout links, destructive GET paths, downloads and other hosts are not followed and are reported. |
| Record  | Refused (`needs_approval`) unless the user approved that step in the flow's approval (ADR-0021). An approved step allows risky actions on **one element**, the requests it causes, and its first dialog; layers 1 and 2 are never lifted. Every such action is listed in the recording and in `refraction_record_finish`. |
| Run     | Enforced by the generated support file (§2.5, ADR-0025): the in-page guard stops a risky action unless its target is in `approvedRisky`; the network rules apply as in record mode. A stopped step makes the flow `guardrail_blocked`. |

**Layer 4: limits.** Dialogs (`confirm`, `alert`, `prompt`) are dismissed and reported, with one
exception: the first dialog opened by a risky action the user approved is accepted, recorded as a
`dialog` entry and replayed with `page.once('dialog', …)` (ADR-0023). Downloads are not accepted. Explore limits (`explore.max_pages` 30, `max_depth` 4,
`max_seconds` 300) are in the config and used by the explore tool when it exists. Uploads only from
`.refraction/fixtures/` arrive with the upload action.

**Agent-facing result.** A refusal throws `GuardrailBlockedError`; the MCP tool returns an error that
names the layer, the element and the reason, and tells the agent not to retry or look for a
workaround and to tell the user. Tool results include any blocked or dismissed decisions
(`guardrail`), and `refraction_record_finish` returns a summary.

**Audit:** every session keeps a decision log (allowed actions, blocked requests and navigations,
dismissed dialogs, a count of allowed requests). In a run, the fixture writes the decisions, with the
step they happened in, into the per-attempt evidence file (§2.5).

**Testing:** `examples/destructive-app` has traps for each layer and a server-side ledger of every
request that reaches it. Chromium maps its fake provider hosts to 127.0.0.1, so a miss shows in the
ledger and nothing reaches the internet. A control test with no guardrails proves the ledger sees
every leak. Fake hosts must not be on Chromium's HSTS preload list.

### 2.4 Recorder and codegen (`packages/browser`, `packages/codegen`)

- The recorder captures each `refraction_act` and `refraction_expect` call with the chosen locator
  and the flow step id.
- Codegen turns a recording into a Playwright spec deterministically. No LLM writes test code (ADR-0005).
- Each spec step carries a `// step:<id>` marker that maps back to the flow.
- `refraction_record_finish` replays the generated spec once; the flow becomes `active` only if it passes.
- The recording itself is saved to `.refraction/recordings/<flow-id>.json`. It is the source specs are
  regenerated from.
- After each action the session waits for load states and for the DOM to stop changing (no
  mutations for 200 ms, at most 3 s) before taking the next snapshot. Single-page apps change routes
  without a page load, so this keeps the agent's snapshot current. Generated specs don't need it;
  they rely on Playwright's auto-waiting.

**Locator strategy (ADR-0017):**
1. The agent picks an element by ref from the AI snapshot (`page.ariaSnapshot({ mode: 'ai' })`).
   The session resolves the element handle and `page.getByRef(ref).normalize()` **before** any
   further aria snapshot, because a new snapshot invalidates refs.
2. If `normalize()` returns a test-id or role locator, it is used as is.
3. If it returns a text-based locator (`getByLabel`, `getByText`, `getByPlaceholder`, `getByAltText`,
   `getByTitle` or CSS), the session tries `getByRole(role, { name, exact: true })` built from the
   element's accessible name. It uses that instead if it matches exactly one element **and** that
   element is the same one. (Example: a `<label>` wrapping a `<select>` made `normalize()` return
   `getByLabel('CustomerChoose a customerAcme')`; this rule gives
   `getByRole('combobox', { name: 'Customer', exact: true })`.)
4. The final locator must match exactly one element, or the action fails and the agent re-snapshots.
5. The quality check (`assessLocator` in `packages/core`) flags CSS/XPath selectors, positional
   locators, and long or numeric text. Flags are returned to the agent as warnings.

Supported actions: `navigate`, `click`, `fill`, `select`, `check`, `uncheck`, `press`.
Supported expectations: `visible`, `hidden`, `text` (contains), `value`, `count`, `url` (path).
An expectation is checked when it's recorded (polling up to the timeout) and only recorded if it holds.

### 2.5 Runner, classifier and healing (`packages/runner`)

**Execution**

- Runs Playwright with Refraction's own generated `tests/refraction/playwright.config.ts` (separate
  from any existing Playwright setup the user has). The CLI is resolved from the **user's project**
  `@playwright/test`, so the runner and the specs use the same instance. It always runs with the
  project root as cwd. Results come from the JSON reporter.
- **Before every run** (ADR-0024) the specs, login setups, support file and config are regenerated
  from the recordings, the flow approvals and `config.yaml`, so older specs move to the current shape
  and a withdrawn risky approval takes effect. Hand edits of generated files are overwritten. A
  pre-flight request to `base_url` (3 seconds) comes next: if it fails, nothing is run and every flow
  is `env`.
- **The support file** `tests/refraction/_refraction.ts` is the only thing specs import besides
  Playwright. It exports `test` and `expect` (a Playwright `test` extended with an automatic fixture),
  and the fixtures `step` and `acceptNextDialog`, and the option `approvedRisky`. The fixture applies
  the run-mode guard (§2.3, ADR-0025), takes a JPEG screenshot after every step, and writes evidence
  per attempt. The project's guardrails are baked into it.
- **Persona login (ADR-0018):** each persona's recorded login flow `_login.<persona>` is generated as
  `tests/refraction/_login.<persona>.setup.ts` in a `setup` project. The setup saves
  `.refraction/.auth/<persona>.json` (gitignored), and the `flows` project depends on `setup` and
  reuses that storage state through `test.use({ storageState })`. Credentials are read at run time
  through a generated `secret('REFRACTION_<PERSONA>_<FIELD>')` helper. The config loads
  `.env.refraction` if it exists. If a login fails, Playwright skips the flows and they are `env`.
- **Reset (ADR-0027):** the optional `reset_command` runs once per run (after the pre-flight, before
  Playwright; a failure stops the run and every flow is `env`), before recording a normal flow, on
  demand through `refraction_reset`, and from the support file before every retry and every
  repetition after the first. Config only, never tool input; 2 minute timeout; last 8 KB of output.
- Workers: 1 (shared test user state). Retries: `run.retries`, default 1 (flaky detection). Timeouts:
  actions 10 seconds, expectations 5 seconds, navigation 30 seconds; `REFRACTION_TIMEOUT_MS` shortens
  the first two.
- **Evidence** under `.refraction/runs/<run id>/` (gitignored): `run.json` (the classified result),
  `playwright.json`, `evidence/<flow>.attempt<N>.json` (steps with screenshots, guardrail decisions per
  step, console and page errors, failed requests, responses of 500 or more),
  `evidence/<flow>/<step>.attempt<N>.jpg`, and Playwright's `results/` with a trace for failures.
  No video. `refraction_run_get` reads a stored run.
- **Report (ADR-0027):** every run writes `report.html` into its folder: one static file, no script,
  no network, all text escaped, with screenshots embedded for flows that did not pass (8 MB cap).
  `refraction_report` returns its path.
- **Retention:** the newest `run.keep_runs` runs are kept (default 20); only run-id folders that
  contain a `run.json` are ever deleted.

**Classification (deterministic rules, ADR-0026).** `classifyTest` in `packages/core` is a pure
function over Playwright's result and the evidence. Rules apply in this order:

| Class               | Rule                                                                                                                                                                | Meaning                         | Agent action                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| `guardrail_blocked` | A guardrail blocked or needed approval for something in the failing step                                                                                            | A safety rule stopped it        | Ask the user: approve the step as risky and record again, or fix the app     |
| `env`               | Pre-flight failed; login failed or skipped the flow (including a login whose expectation fails); missing secret; connection error; 500 or more in the failing step | Not a test result               | Tell the user; change nothing                                                |
| `flaky`             | Failed, then passed on retry                                                                                                                                        | Unstable; won't block           | Flag it to the user                                                          |
| `outdated`          | The failing step is an **action** and its locator was not found or is ambiguous                                                                                     | UI changed; the flow is `stale` | Record the flow again (approval still applies); healing comes in M2          |
| `bug`               | An **expectation** failed (value differs, or its element is missing), or an action found its element but could not use it                                           | App no longer behaves as agreed | Fix the app, re-run; never edit expectations without asking                 |
| `unknown`           | Nothing matched, or Playwright reported no result                                                                                                                   | Refraction can't tell           | Read the reason, tell the user, don't guess                                  |
| `passed`            | All steps passed                                                                                                                                                    | OK                              | None                                                                         |

The rules read Playwright's error wording; tests use real messages. With `repeat_each`, the first
repetition that did not pass represents the flow. `outdated` flows are marked `stale`.

**Healing:** only for `outdated`. Re-snapshot, propose a new locator by matching role, name and
context, and show it as a diff that is applied only after user confirmation. **Expectations are never
changed by healing**; changing one means editing the flow, which sends it back to `draft`.

### 2.6 API (`apps/api`)

A Hono API on Node with two clients: the MCP sync client and the portal SPA (ADR-0012). It shares
Zod schemas with `packages/core` and exposes a typed Hono RPC client.

Responsibilities:

- Auth (Better Auth: GitHub, Google, email magic link) and sessions for the SPA
- API keys for the sync client (scoped per project; stored hashed)
- Sync endpoints: runs, flow and step results, flow definitions; signed upload URLs for evidence
- Portal data endpoints: projects, flows, runs, trends
- Share pages: server-rendered HTML for public run reports (OG tags, expiring tokens)
- Stripe webhooks and plan limits
- Retention job: deletes runs and artifacts past the plan's window

**Sync model**

- Default (when the portal is enabled): run metadata, per-flow and per-step results, flow
  definitions, failure messages. No screenshots, no credentials.
- Evidence (separate opt-in): screenshots, traces, videos, uploaded compressed.
- Never synced: `.env.refraction`, storage states, persona credentials, source code.
- Client-driven and retried on failure; local runs keep working offline.

### 2.7 Portal web app (`apps/web`)

A Vite + React SPA (ADR-0012). It never runs tests and never reaches the user's app.

| Area       | Features                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Auth       | Sign in with GitHub or Google; email magic link fallback                                                                          |
| API keys   | Create and revoke keys for the sync client                                                                                        |
| Projects   | Created on first sync; name, framework, last run, pass rate                                                                       |
| Flows      | Read-only mirror: plain-language steps, status, version history, last result                                                      |
| Runs       | List: date, trigger (manual or agent), counts by class, duration                                                                  |
| Run detail | Per flow: class. Per step: screenshot, action, expectation result. Trace viewer, video, console and network errors, guardrail log |
| Trends     | Pass rate over time, flaky flows, most-failing flows                                                                              |
| Sharing    | Public read-only share link per run report (expiring)                                                                             |
| Billing    | Plan, usage, upgrade via Stripe Checkout                                                                                          |

## 3. Data model

### 3.1 Files in the user's repo

```
repo/
├── .refraction/
│   ├── config.yaml            # committed
│   ├── flows/*.yaml           # committed: source of truth
│   ├── recordings/*.json      # committed: recorded steps; specs are generated from these
│   ├── fixtures/              # committed: upload files, test data
│   ├── .auth/                 # gitignored: storage states
│   ├── explore/               # gitignored: latest.json and the newest five crawls
│   └── runs/<run id>/         # gitignored: run.json, playwright.json, evidence/, results/
├── tests/refraction/
│   ├── playwright.config.ts   # generated, committed
│   ├── _refraction.ts         # generated, committed: support file (fixture, guards, guardrails)
│   ├── _login.<persona>.setup.ts  # generated login setup per persona, committed
│   └── *.spec.ts              # generated, committed
└── .env.refraction            # gitignored: persona credentials
```

**Secrets in flows (ADR-0018):** fill values `{{persona.username}}` and `{{persona.password}}` are
resolved from `REFRACTION_<PERSONA>_USERNAME` / `_PASSWORD` when the action runs. Recordings store only
`secret: "username" | "password"`, never the value. Specs read the env var at run time.

**`config.yaml`** (the schema rejects unknown keys, so a typo can't silently drop a setting)

```yaml
version: 1
project: my-saas
base_url: http://localhost:3000
personas: # name -> description; credentials come from REFRACTION_<NAME>_USERNAME / _PASSWORD
  admin:
    description: Workspace owner with billing access
browser:
  headed_record: true
  test_id_attribute: data-testid
guardrails:
  allowed_hosts: [] # besides localhost, 127.0.0.1, ::1, *.localhost, *.local, *.test
  extra_risky_keywords: []
  network_allow: []
explore:
  max_pages: 30
  max_depth: 4
  max_seconds: 300
reset_command: npm run db:seed:test # optional: puts the app's data back; config only
run:
  retries: 1 # 0 to 3; a flow that fails then passes is `flaky`
  keep_runs: 20 # runs kept in .refraction/runs/
```

Planned keys, not accepted by the schema until the slice that implements them: `dev_server`
(`command`, `ready_path`), `portal` (`enabled`, `upload_evidence`).

**Flow (`flows/*.yaml`)**

```yaml
id: create-invoice
name: Create an invoice
persona: admin
status: active # draft | approved | active | stale
priority: critical # critical | high | normal
description: >
  An admin creates a new invoice for an existing customer and sees it in the list.
preconditions:
  - Customer "Acme Corp" exists (seeded)
steps:
  - id: s1
    do: Open the Invoices page
    expect:
      - The page title "Invoices" is visible
  - id: s2
    do: Click "New invoice"
  - id: s3
    do: Choose customer "Acme Corp", add item "Consulting" with amount 1,000,000
    expect:
      - The total shows "Rp 1.000.000"
  - id: s4
    do: Click "Save as draft"
    expect:
      - A success message "Invoice saved" appears
      - The new invoice appears in the list with status "Draft"
source:
  generated_by: agent
  derived_from: [code:app/invoices/new/page.tsx, explore:/invoices]
approval: # written by Refraction only (ADR-0021)
  content_hash: v1:sha256:9f2c…
  approved_at: 2026-11-22T10:00:00Z
  via: elicitation # elicitation | chat
  # user_said: "yes, go" (chat approvals: the user's own words)
  approved_risky_steps: [] # steps where the user allows the risky action (§2.3)
```

The spec path is derived from the id (`tests/refraction/<id>.spec.ts`, or `<id>.setup.ts` for login
flows) and is not stored. A recording (`.refraction/recordings/<id>.json`) keeps a snapshot of the
flow it was made from, its `flow_hash`, the `risky_actions` performed under an approval, and any
`dialog` the user allowed to be accepted (ADR-0022, ADR-0023).

**Generated spec (shape)**

```ts
// Generated by Refraction from .refraction/flows/create-invoice.yaml. Do not edit by hand.
import { test, expect } from '@playwright/test';
test.use({ storageState: '.refraction/.auth/admin.json' });

test('Create an invoice', async ({ page }) => {
  // step:s1 Open the Invoices page
  await page.goto('/invoices');
  await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible();
  // step:s2 Click "New invoice"
  await page.getByRole('button', { name: 'New invoice' }).click();
  // ...
});
```

### 3.2 Portal database (Postgres, Drizzle)

```
User(id, email, name, auth_provider, created_at)
Plan(user_id, tier, stripe_customer_id, status, renews_at)
Project(id, owner_id, name, slug, framework, created_at)
ApiKey(id, project_id, hash, label, last_used_at, revoked_at)
Flow(id, project_id, flow_key, version, name, persona, status, definition_json, updated_at)
Run(id, project_id, trigger, started_at, duration_ms, counts_json, client_version)
FlowResult(id, run_id, flow_id, flow_version, class, duration_ms, error_message)
StepResult(id, flow_result_id, step_id, status, action_desc, expectation_desc, artifact_id?)
Artifact(id, run_id, kind[screenshot|trace|video|log], storage_key, size_bytes, expires_at)
ShareLink(id, run_id, token_hash, expires_at, created_by)
```

## 4. MCP ↔ API protocol

- HTTPS JSON, authenticated with a project API key (`Authorization: Bearer`).
- Contract: Hono routes validated with Zod schemas from `packages/core`; the MCP sync client uses
  the typed Hono RPC client.
- Evidence uploads go straight to object storage with signed URLs issued by the API.
- Endpoint list: TBD in the M3 analysis.

## 5. Security & privacy

- Guardrails are enforced in code (§2.3, ADR-0009).
- Persona credentials live in `.env.refraction` (gitignored) and never leave the machine.
- Storage states (`.refraction/.auth/`) are gitignored and never synced.
- Evidence stays local unless the user opts in; uploaded artifacts expire with the plan's retention
  and are served with signed URLs.
- API keys are stored hashed; share links use hashed, expiring tokens.
- The cloud never connects to the user's app (ADR-0006).

## 6. Deployment

| Part                    | Where                                                     |
| ----------------------- | --------------------------------------------------------- |
| MCP server              | public npm package `@<scope>/refraction`, runs locally via `npx` (ADR-0030) |
| API (`apps/api`)        | Railway or Fly.io (Cloudflare Workers is an option later) |
| Portal SPA (`apps/web`) | Cloudflare Pages                                          |
| Database                | Neon (Postgres)                                           |
| Evidence storage        | Cloudflare R2                                             |
| Landing page            | Static page in v1; Astro later                            |

## 7. Tech stack

| Part                               | Choice                                                      | ADR      |
| ---------------------------------- | ----------------------------------------------------------- | -------- |
| Language                           | TypeScript 7 everywhere; Node ≥ 22 (develop on 24)          | ADR-0011, ADR-0014 |
| Monorepo                           | pnpm workspaces (pnpm 12 via corepack)                      | ADR-0011 |
| MCP                                | MCP TypeScript SDK v2 (`@modelcontextprotocol/server`), stdio | ADR-0016 |
| Browser automation and test runner | `playwright`, `@playwright/test` 1.65 (pinned exactly)      | ADR-0011, ADR-0017 |
| Schemas                            | Zod → JSON Schema (shared by MCP and API)                   | ADR-0011 |
| API                                | Hono on Node, `@hono/zod-validator`, Hono RPC client        | ADR-0012 |
| Frontend                           | Vite + React, TanStack Router + Query, Tailwind + shadcn/ui | ADR-0012 |
| ORM / migrations                   | Drizzle                                                     | ADR-0012 |
| Auth                               | Better Auth (GitHub, Google, email magic link)              | ADR-0012 |
| Billing                            | Stripe Billing + Checkout                                   | ADR-0012 |
| Lint and format                    | Biome v2 (code only; Markdown is excluded)                  | ADR-0015 |
| Tests                              | Vitest (unit, integration, MCP end-to-end)                  | ADR-0015 |
| Typecheck and bundling             | `tsc --noEmit` per package; tsdown bundles only `packages/mcp` | ADR-0015 |

### 7.1 Repository layout

```
refraction/
├── packages/
│   ├── core/          # flow schema, config, guardrail engine, locator strategy, classifier
│   ├── browser/       # guarded browser session, snapshot, recorder
│   ├── codegen/       # recording → Playwright spec
│   ├── runner/        # executes specs, collects evidence, classifies, local HTML report
│   ├── sync/          # portal client
│   └── mcp/           # MCP server: tools, prompts, init/agent-rule writer (published package)
├── apps/
│   ├── api/           # Hono API: sync, portal data, auth, billing webhooks, share pages
│   └── web/           # Vite + React portal (dashboard SPA)
├── examples/
│   └── demo-app/      # sample app with seeded personas, used to test Refraction itself
├── docs/              # core docs, analysis, plans, changelogs, assets
├── .claude/           # workflow skills and scripts
└── CLAUDE.md          # agent workflow
```

## Revision history

| Date       | Change                                                                                 | Ref                                 |
| ---------- | -------------------------------------------------------------------------------------- | ----------------------------------- |
| 2026-11-22 | Initial architecture from the v1 specification (split from the root `PROJECT_PLAN.md`) | analysis 00001, ADR-0004 … ADR-0012 |
| 2026-11-22 | M0: locator strategy (normalize + role preference), snapshot settling, recordings dir, persona login setup projects, secret placeholders, tech stack versions and toolchain | plan 00001, ADR-0014 … ADR-0018 |
| 2026-11-24 | Status line: M0 implemented, the rest still designed | plan 00001, changelog 00003 |
| 2026-11-24 | §2.3 guardrails as built in record mode (network rules for unknown hosts, keyword scope, dialogs, destructive-app tests); §3.1 config reflects the strict schema and drops the stale persona keys | plan 00002, ADR-0020 |
| 2026-11-25 | §2.1 lifecycle with approval hash and the stale rule; §2.2 flow tools; §2.3 approved risky steps and dialogs; §3.1 flow file without `spec`, with the `approval` block and what a recording keeps | plan 00003, ADR-0021 … ADR-0023 |
| 2026-11-25 | §2.3 run mode; §2.5 generated support file, regeneration, evidence, run folder and the classification rules (with `unknown`); §3.1 file tree and `run` config | plan 00004, ADR-0024 … ADR-0026 |
| 2026-11-25 | §2.2 `refraction_reset` and `refraction_report` as built; §2.5 reset, report and retention; §3.1 `reset_command` and `run.keep_runs` | plan 00005, ADR-0027 |
| 2026-12-05 | §2.2 onboarding as built: `init` and `check_env` inputs and outputs, prompts `setup` and `verify-feature`, credential redaction, the agent rule block and its current text, `.mdc` for Cursor | plan 00006, ADR-0028 |
| 2026-12-05 | §2.2 `refraction_explore` and `propose-flows` as built; §2.3 explore mode; §3.1 `.refraction/explore/` | plan 00007, ADR-0029 |
| 2026-12-05 | §2.2 distribution: public scoped npm package `@<scope>/refraction`, one-line `npx` install, published from M1 slice 5; §6 deployment row | ADR-0030 |
