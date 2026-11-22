# Refraction: Project Plan & v1 Specification

> Date: 2026-11-22 · Status: **v1 scope agreed** · Background: [IDEA_VALIDATION.md](IDEA_VALIDATION.md)

---

## 1. Product summary

**One sentence:**
> Refraction is a local MCP that turns your app's user flows into plain-language test scenarios, runs them safely with Playwright against your dev server, and makes your coding agent prove its feature works before it says "done". The portal keeps your history, evidence and shareable reports.

**Name and philosophy:** in Dota 2, Templar Assassin's *Refraction* blocks incoming hits automatically. Refraction blocks regressions the same way, during development and before the app is deployed anywhere.

### 1.1 Target user
- Solo builders and small teams who **build their apps with coding agents** (Claude Code, Cursor, Codex, Windsurf, etc.)
- They have **no QA engineer**, and often have no tests at all
- They are not necessarily testing experts, and **won't read or maintain Playwright code**
- Their app runs on a **local dev server** (`localhost`) while they build

### 1.2 Core promise
1. "Tell me how your users use your app, or let me find out, and I'll turn it into tests you can read."
2. "Every time your agent finishes a feature, your flows are re-checked automatically."
3. "Nothing dangerous happens. Refraction never deletes, pays, or emails anyone for real."

---

## 2. v1 decisions (agreed)

| # | Decision | Implication |
|---|---|---|
| D1 | **MCP first.** Main entry point is an MCP server for coding agents. | The developer experience inside the coding agent is the product. |
| D2 | **The AI runs in the user's coding agent (option A).** Refraction does not call an LLM in v1. | About $0 AI cost per user. Refraction supplies tools, structured data, instructions and guardrails; the host agent does the reasoning. |
| D3 | **Local execution only.** The browser and Playwright run on the user's machine against the dev server. | No tunnels and no cloud browsers. The portal never reaches the user's app. |
| D4 | **The user provides ready test users (personas).** | No signup, OAuth or 2FA automation. Credentials stay local. |
| D5 | **Flow-based, no "E2E vs specific" choice.** | The unit of work is a **user flow** (persona + steps + expected outcomes). "Run all flows" is the regression suite. |
| D6 | **Guardrails enforced in code**, in layers. | Guardrails are not prompt instructions; Refraction's browser refuses unsafe actions. |
| D7 | **No CI in v1.** The automatic trigger is the coding agent itself, through an agent rule or hook. | Generated tests are plain Playwright files in the user's repo, so CI is a small add later. |
| D8 | **Portal for history, evidence, reports and sharing.** Uploading is opt-in. | Works fully offline without an account. The account adds history and sharing. |
| D9 | **Monetize the portal (retention, projects, sharing), not credits.** | Credits come only with future cloud and AI features (§11). |

---

## 3. Goals and non-goals

### 3.1 v1 goals
- From install to first passing flow in **under 15 minutes** on a typical Next.js or Vite app
- Flows a non-tester can read and confirm
- Generated tests that are **deterministic** (no LLM at run time) and live in the user's repo
- Zero destructive side effects during exploration and runs
- Failures **classified** clearly: real bug, outdated test, environment problem, or flaky
- Portal with run history, step-by-step evidence and shareable report links

### 3.2 Non-goals for v1 (deliberately cut)
- CI/CD integration (GitHub Actions, GitLab)
- Testing deployed, staging or production URLs
- Cloud browsers or tunnels to localhost
- Server-side LLM calls, AI triage, credits
- Mobile apps, visual regression, load or performance testing, API-only testing
- Automating signup, OAuth, SSO, 2FA or CAPTCHA
- A no-code test editor in the portal
- A separate selector database or catalog
- Team features (roles, seats, comments), SSO/SAML, self-hosted enterprise

---

## 4. Core concepts

| Concept | Definition |
|---|---|
| **Project** | One app (one repo) set up with Refraction. |
| **Persona** | A named test user with a role (e.g. `admin`, `member`, `new_user`). Credentials live locally only. |
| **Flow** | A user journey: persona + ordered steps + expected outcomes, in plain language. It is the source of truth and is reviewed by the user. |
| **Step** | One user action (navigate, click, fill, select, upload, wait) with optional **expectations** (assertions). |
| **Recording** | The process where the agent performs a flow in Refraction's guarded browser and Refraction captures each action with a robust locator. |
| **Spec** | The Playwright test file **generated deterministically** from a recording. No LLM writes test code. |
| **Run** | Executing one or more specs. Produces results, evidence and a report. |
| **Evidence** | A screenshot for each step, plus a trace, a video for failures, console errors and failed network requests. |
| **Guardrail** | A rule enforced by Refraction's browser and network layer that blocks unsafe actions. |

### 4.1 Flow lifecycle

```
draft ──(user confirms in plain language)──> approved ──(agent records it)──> active
  ▲                                                                            │
  └──────────── stale  <── (app changed: locator fails / user edits flow) ─────┘
```
- Only **approved** flows can be recorded. Only **active** flows run in the regression suite.
- Editing a flow's steps or expectations moves it back to `draft`, which needs re-approval.
- A step the guardrails flag as risky needs explicit approval for that step (§8.3).

---

## 5. User journey (v1)

1. **Install**: the user adds the MCP to their coding agent (one command or one config snippet).
2. **Init**: the user says *"set up Refraction"*. The agent calls `refraction_init`:
   - detects the framework and dev server URL, and writes `.refraction/config.yaml`
   - creates `.env.refraction` (gitignored) for persona credentials
   - adds the **agent rule** to `CLAUDE.md` / `AGENTS.md` / `.cursor/rules` (with the user's consent)
3. **Personas**: the user fills in test-user credentials. `refraction_check_env` checks that the dev server is reachable and each persona can log in.
4. **Explore**: the agent calls `refraction_explore` for each persona. Refraction crawls the app in the guarded browser and returns a map of pages and interactive elements. The agent also reads the codebase (routes, components, forms, business rules).
5. **Propose flows**: the agent proposes 5–10 critical flows in plain language, with expected outcomes taken from the code and the UI, and saves them as `draft`.
6. **Review**: the user reads the flows (in chat, or in the local report or portal), edits them, adds new ones, and approves them. Flows become `approved`.
7. **Record**: for each approved flow, the agent performs it step by step through Refraction's browser tools. Refraction records the actions and generates the Playwright spec. The flow becomes `active`.
8. **Run**: `refraction_run` runs the specs deterministically and returns classified results plus a local HTML report.
9. **Fix loop**: on a real bug, the agent gets the failure details plus evidence and fixes the app. On an outdated locator, the agent proposes a heal (§9.3).
10. **Automatic re-check**: from then on, the agent rule makes the agent run the affected flows after every feature, before it says "done".
11. **Portal (optional)**: the user connects an API key, and run summaries (plus evidence, if they opt in) sync to the portal for history and sharing.

---

## 6. System architecture

```
┌──────────────────────── User's machine ─────────────────────────┐
│                                                                 │
│  Coding agent (Claude Code / Cursor / Codex ...)                │
│      │  ▲   the LLM reasoning happens here (user's own model)   │
│      ▼  │   MCP (stdio)                                         │
│  ┌──────────────────── Refraction MCP server ────────────────┐  │
│  │  Tools layer      (init, explore, flows, record, run ...) │  │
│  │  Guardrail engine (URL allowlist, action filter, network) │  │
│  │  Guarded browser  (Playwright, owned by Refraction)       │  │
│  │  Recorder + spec generator (deterministic codegen)        │  │
│  │  Runner           (npx playwright test) + classifier      │  │
│  │  Local report     (HTML) + sync client (opt-in)           │  │
│  └───────────────────────────────────────────────────────────┘  │
│      │ files                                     │ browser      │
│      ▼                                           ▼              │
│  repo/.refraction/  repo/tests/refraction/   localhost:3000     │
└─────────────────────────────────┬───────────────────────────────┘
                                  │ HTTPS (opt-in, API key)
                                  ▼
┌──────────────────────── Refraction cloud ───────────────────────┐
│  Portal web app ── API ── Postgres                              │
│                     └── Object storage (evidence, reports)      │
│                     └── Billing (Stripe)                        │
└─────────────────────────────────────────────────────────────────┘
```

**Key principles**
- **Two kinds of work, kept apart.** The AI part (exploring, proposing flows, choosing actions while recording) happens in the host agent. The deterministic part (codegen, running, classifying, reporting) happens in Refraction's code.
- **No LLM on the run path.** A run is `playwright test` plus Refraction's classifier. Same input, same result.
- **The repo is the source of truth.** Flows (YAML) and specs (TS) are committed to the user's repo. The portal is a mirror plus history, never the only copy.
- **Credentials and evidence are local by default.**

---

## 7. MCP server specification

### 7.1 Distribution
- npm package `refraction-mcp` (name to be confirmed), started with `npx -y refraction-mcp`
- stdio transport
- Bundles or installs Playwright Chromium on first run (`refraction_init` handles it)
- Supported hosts at launch: **Claude Code, Cursor, Codex**. Windsurf and VS Code are best-effort.

### 7.2 Tools

Each tool returns structured JSON plus a short `next_step` hint the agent can follow. Each tool's description says when to use it.

**Setup**

| Tool | Purpose | Key inputs | Output |
|---|---|---|---|
| `refraction_init` | Set up the project | `base_url?`, `add_agent_rule: bool` | Detected framework, files created, next steps |
| `refraction_check_env` | Check the dev server and personas | `persona?` | Reachable yes/no, login result per persona, guardrail config summary |
| `refraction_reset` | Run the user-defined reset or seed command | `persona?` | Exit status and output |

**Exploration**

| Tool | Purpose | Key inputs | Output |
|---|---|---|---|
| `refraction_explore` | Crawl the app as a persona, with bounded depth and pages | `persona`, `start_path?`, `max_pages` (default 30) | Page map: routes, titles, forms, interactive elements (accessibility roles and names), links, risky elements flagged |
| `refraction_snapshot` | Accessibility snapshot of the current page in the guarded browser | none | Element tree with stable `ref`s for actions |

**Flows**

| Tool | Purpose | Key inputs | Output |
|---|---|---|---|
| `refraction_flow_save` | Create or update a flow (checked against the schema) | flow object | Flow id, status (`draft`), validation errors |
| `refraction_flow_list` | List flows | `status?`, `persona?` | Flows with status |
| `refraction_flow_get` | Get one flow | `flow_id` | Full flow |
| `refraction_flow_approve` | Mark a flow approved **after the user confirms** | `flow_id`, `approved_risky_steps?: string[]` | New status |
| `refraction_flow_delete` | Delete a flow and its spec | `flow_id` | ok |

> `refraction_flow_approve` must only be called after the user explicitly confirms. The tool description says so, and the agent rule repeats it. In the portal or local report, approval can also be done by clicking a button.

**Recording**

| Tool | Purpose | Key inputs | Output |
|---|---|---|---|
| `refraction_record_start` | Start recording an approved flow; logs in as its persona | `flow_id` | Session id, first snapshot |
| `refraction_act` | Perform one action in the guarded browser | `action` (navigate, click, fill, select, check, upload, press, wait_for), `ref` or `url`, `value?`, `step_id` | Result, new snapshot, guardrail decision |
| `refraction_expect` | Record an expectation | `kind` (visible, text, url, count, value, toast/alert), `ref?`, `expected`, `step_id` | Pass/fail now, recorded |
| `refraction_record_finish` | End recording, generate the spec, replay it once to verify | `session_id` | Spec path, verification result, flow → `active` |
| `refraction_record_abort` | Abort recording | `session_id` | ok |

**Running and maintenance**

| Tool | Purpose | Key inputs | Output |
|---|---|---|---|
| `refraction_run` | Run active flows | `flow_ids?` (default: all active), `persona?`, `retries` (default 1) | Run id, per-flow result with classification, failure details, report path |
| `refraction_run_get` | Get details of a past local run | `run_id` | Full result plus evidence paths |
| `refraction_heal` | Propose a locator fix for flows that failed on a locator | `run_id`, `flow_id` | Proposed diff. Applied only after confirmation; assertion changes are never auto-applied. |
| `refraction_report` | Open or return the local HTML report | `run_id?` | File path |
| `refraction_sync` | Upload a run to the portal (opt-in) | `run_id`, `include_evidence: bool` | Portal URL |

### 7.3 MCP prompts
- `refraction/setup`: guided setup conversation
- `refraction/propose-flows`: instructions for turning the explore output plus the codebase into good flows (critical paths first, expected outcomes taken from code, plain language)
- `refraction/verify-feature`: what the agent does after finishing a feature (choose the affected flows, run them, fix or report)

### 7.4 Agent rule (written by `init` with consent)
Added to `CLAUDE.md`, `AGENTS.md` or `.cursor/rules/refraction.md`:
```md
## Refraction
- After you finish implementing or changing a feature, call `refraction_run` for the
  affected flows (or all active flows if unsure) BEFORE telling the user you are done.
- If a flow fails with `bug`, fix the app and re-run. If it fails with `outdated`,
  propose `refraction_heal` and ask the user. Never edit expectations without asking.
- Never call `refraction_flow_approve` without the user's explicit confirmation.
- When you add a new user-facing feature, propose a new flow for it.
```

---

## 8. Guardrails specification

Guardrails apply to everything that happens in **Refraction's own browser**: exploring, recording and running. They are enforced in code. The agent cannot override them; only the user can, by editing config.

### 8.1 Layer 1: environment (URL allowlist)
- Allowed by default: `localhost`, `127.0.0.1`, `[::1]`, `*.localhost`, `*.local`, `*.test`
- Any other host for `base_url` → **refused**, unless the user adds it to `guardrails.allowed_hosts` in the config (with a warning if it looks like production, e.g. no dev or staging label)
- Navigating away from allowed hosts during a session is blocked (except to configured third-party test hosts)

### 8.2 Layer 2: network
- Outgoing requests from the page to known **payment, email, SMS and push** APIs are **blocked by default**. Seed blocklist: Stripe (`api.stripe.com`), PayPal, Midtrans, Xendit, SendGrid, Mailgun, Postmark, Resend, AWS SES, Twilio, Vonage, Firebase Cloud Messaging, OneSignal. It can be extended.
- Requests to the app's own backend on allowed hosts pass through.
- Blocked requests are logged as evidence ("blocked by guardrail"), and the run notes them, so flows that depend on them get flagged rather than silently failing.
- Users can allowlist specific test endpoints (e.g. a Stripe test-mode proxy) explicitly.

### 8.3 Layer 3: action filter
Before any click or submit, Refraction checks the target element's accessible name, text, `aria-label`, `name`, `id`, nearby form action and URL path against the risk rules:
- **Risky keywords** (configurable, multilingual: EN and ID in v1): delete, remove, destroy, drop, purge, deactivate, close account, cancel subscription, unsubscribe, pay, checkout, purchase, buy, transfer, withdraw, send, invite, publish, reset all, hapus, bayar, kirim, transfer, nonaktifkan, …
- **Risky HTTP**: form submits or fetches with `DELETE`, or to paths that match `/delete|/destroy|/remove|/pay|/checkout|/transfer`

Behaviour by mode:

| Mode | Risky action |
|---|---|
| Explore | **Never performed.** Recorded as "risky element found, skipped". |
| Record | **Blocked** unless that step id is in the flow's `approved_risky_steps` (approved by the user). |
| Run | Allowed only for steps that were approved during recording. Anything unexpected is blocked and the run is marked `guardrail_blocked`. |

### 8.4 Layer 4: limits
- Exploring: max pages (default 30), max depth (default 4), max session time (default 5 min)
- No file downloads executed. Uploads only use fixture files from `.refraction/fixtures/`
- Dialogs such as `confirm()` are dismissed (cancel) by default while exploring

### 8.5 Guardrail audit
Every session logs its guardrail decisions (allowed, blocked, needs approval) to the run evidence, so the user can see what Refraction refused to do.

---

## 9. Running, classification and healing

### 9.1 Execution
- `refraction_run` → runs `npx playwright test tests/refraction/...` with Refraction's generated `playwright.config` (separate from any existing Playwright setup the user has)
- Per persona: log in once, save the storage state to `.refraction/.auth/<persona>.json` (gitignored), and reuse it
- Optional `reset_command` before the run (e.g. `npm run db:seed:test`)
- Workers: 1 by default (a shared test user plus shared state makes parallel runs flaky). Configurable.
- Retries: 1 by default (used to detect flaky tests)
- Evidence: a screenshot after each step, plus a trace and video for failures, console errors, and failed or blocked requests

### 9.2 Failure classification (deterministic rules)

| Class | Rule | Meaning for the user | Agent action |
|---|---|---|---|
| `passed` | All steps passed | ✅ | None |
| `bug` | The element was found and the action succeeded, but an **expectation failed** | The app no longer behaves as agreed | Fix the app, re-run |
| `outdated` | **Locator not found** or ambiguous, and the page itself loaded fine | The UI changed; the test needs updating | Propose a heal |
| `env` | Dev server unreachable, persona login failed, 5xx on navigation, reset command failed | Not a test result; fix the environment | Report it to the user |
| `flaky` | Failed, then passed on retry | Unstable; won't block | Flag; track the flake rate |
| `guardrail_blocked` | A guardrail blocked a step | A safety rule stopped it | Ask the user to approve it or change the flow |

### 9.3 Healing rules
- Only for `outdated`. Refraction re-snapshots the page and proposes a new locator by matching role, name and nearby context.
- The heal is shown as a **diff** and applied only after the user confirms.
- **Expectations are never changed by healing.** Changing an expectation means editing the flow, which sends it back to `draft` for re-approval.

### 9.4 Locator strategy (used by the generator)
Priority: `getByTestId` (if present) → `getByRole(role, { name })` → `getByLabel` → `getByPlaceholder` → `getByText` (exact) → scoped CSS as a last resort, flagged as fragile in the report. The generator suggests adding `data-testid` to the app when only fragile locators are available, and the agent can do it.

---

## 10. Files and formats (in the user's repo)

```
repo/
├── .refraction/
│   ├── config.yaml            # committed
│   ├── flows/
│   │   ├── login.yaml         # committed: source of truth
│   │   └── create-invoice.yaml
│   ├── fixtures/              # committed: upload files, test data
│   ├── .auth/                 # gitignored: storage states
│   └── runs/                  # gitignored: local results, evidence, reports
├── tests/refraction/
│   ├── playwright.config.ts   # generated, committed
│   ├── login.spec.ts          # generated, committed
│   └── create-invoice.spec.ts
└── .env.refraction            # gitignored: persona credentials
```

### 10.1 `config.yaml`
```yaml
version: 1
project: my-saas
base_url: http://localhost:3000
dev_server:
  command: npm run dev          # optional: Refraction can start it if it isn't running
  ready_path: /
reset_command: npm run db:seed:test   # optional
personas:
  admin:
    login_path: /login
    username_env: REFRACTION_ADMIN_EMAIL
    password_env: REFRACTION_ADMIN_PASSWORD
    description: Workspace owner with billing access
  member:
    login_path: /login
    username_env: REFRACTION_MEMBER_EMAIL
    password_env: REFRACTION_MEMBER_PASSWORD
guardrails:
  allowed_hosts: []             # extra hosts besides the local defaults
  extra_risky_keywords: []
  network_allow: []             # explicit exceptions to the network blocklist
explore:
  max_pages: 30
  max_depth: 4
portal:
  enabled: false
  upload_evidence: false
```

### 10.2 Flow format (`flows/*.yaml`)
```yaml
id: create-invoice
name: Create and send an invoice
persona: admin
status: active            # draft | approved | active | stale
priority: critical        # critical | high | normal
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
approved_risky_steps: []  # e.g. [s5] if the user approved a "Send" step
source:
  generated_by: agent
  derived_from: [code:app/invoices/new/page.tsx, explore:/invoices]
approved_by_user_at: 2026-11-22T10:00:00Z
spec: tests/refraction/create-invoice.spec.ts
```
- `do` and `expect` are plain language, and they're what the user reviews.
- The recorder links each step id to concrete actions and locators in the generated spec (a comment marker in the spec maps back to the step id).

### 10.3 Generated spec (shape)
```ts
// Generated by Refraction from .refraction/flows/create-invoice.yaml. Do not edit by hand.
import { test, expect } from '@playwright/test';
test.use({ storageState: '.refraction/.auth/admin.json' });

test('Create and send an invoice', async ({ page }) => {
  // step:s1 Open the Invoices page
  await page.goto('/invoices');
  await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible();
  // step:s2 Click "New invoice"
  await page.getByRole('button', { name: 'New invoice' }).click();
  // ...
});
```

---

## 11. Web portal specification

### 11.1 Purpose
The portal is history, evidence and sharing for local runs. It never runs tests and never reaches the user's app.

### 11.2 v1 features
| Area | Features |
|---|---|
| Auth | Sign in with GitHub or Google. Email magic link as a fallback. |
| API keys | Create and revoke keys for the MCP sync client (scoped per project) |
| Projects | Created automatically on first sync. Shows name, framework, last run, pass rate. |
| Flows | Read-only mirror of the synced flows: plain-language steps, status, version history, last result |
| Runs | List: date, trigger (manual or agent), counts by class, duration |
| Run detail | Per flow: status and class. Per step: screenshot, action, expectation result. Failure trace viewer, video, console and network errors, guardrail log. |
| Trends | Pass rate over time, flaky flows, most-failing flows |
| Sharing | Public, read-only share link for one run report (it can expire). Use case: "show my client it's tested." |
| Billing | Plan, usage (projects, retention), upgrade via Stripe Checkout |

### 11.3 Sync model
- **Default sync (when the portal is enabled):** run metadata, per-flow and per-step results, flow definitions, failure messages. No screenshots or credentials.
- **Evidence sync (separate opt-in):** screenshots, traces, videos, uploaded compressed.
- **Never synced:** `.env.refraction`, storage states, persona credentials, source code.
- Sync is driven by the client (MCP → API) and retried on failure. Local runs keep working offline.

### 11.4 Data model (v1)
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
A retention job deletes Runs and Artifacts past the plan's retention window.

---

## 12. Monetization (v1)

| Tier | Price (initial guess, to be validated) | Includes |
|---|---|---|
| **Free** | $0 | Full local MCP (unlimited local runs, local HTML report). Portal: 1 project, 7 days of history, metadata only (no evidence upload), no share links. |
| **Pro** | ~$15–29/mo | Unlimited projects, 90 days of history, evidence upload (with a storage cap, e.g. 5 GB), share links, flow version history, trends |
| **Team** (later, not v1) | Per seat | Shared projects, roles, comments, longer retention |

**Principles**
- The local MCP is never crippled. It's the distribution channel.
- Pay for **convenience, memory and proof** (history, evidence, sharing), not for basic testing.
- **No credits in v1.** Credits arrive with cloud features that cost money (§15).
- Validate the price during the private beta (§14, M2) before launching billing.

---

## 13. Tech stack

| Part | Choice | Why |
|---|---|---|
| MCP server, recorder, runner | **TypeScript (Node 20+)**, official MCP TypeScript SDK, `playwright` / `@playwright/test` | Playwright is Node-native. Same language as the generated specs. `npx` distribution. |
| Monorepo | pnpm workspaces | One repo, shared types (flow schema) |
| Flow schema | Zod (TS) → JSON Schema | One schema validates YAML locally and payloads in the API |
| Portal API | **Hono** on Node, with `@hono/zod-validator` and the Hono RPC client | One standalone API serves two clients: the MCP sync client and the portal frontend. One typed contract and the same Zod schemas from `packages/core`, end to end. Portable (Node, Bun or Cloudflare Workers). |
| Portal frontend | **Vite + React**, TanStack Router + TanStack Query, Tailwind + shadcn/ui | The portal is mostly a logged-in dashboard with no server-rendering or SEO needs. A static SPA is simple and quick to build. |
| Share pages | Server-rendered HTML from the Hono API | Quick to load, link previews (OG tags) work, no client app needed |
| Landing page | Static page for v1; **Astro** later if marketing grows | Keeps the portal app focused |
| ORM / migrations | **Drizzle** | Lightweight, SQL-first, TypeScript-native |
| Database | Postgres (managed: Neon) | Relational data; simple |
| Object storage | S3-compatible (Cloudflare R2) | Cheap storage for evidence; signed URLs |
| Auth | **Better Auth** (GitHub, Google, email magic link) | Works with any framework and integrates with Hono |
| Billing | Stripe Billing + Checkout | Standard |
| Hosting | API on Railway or Fly.io (Cloudflare Workers is an option later); frontend on Cloudflare Pages; Neon; R2 | Cheap, simple, no lock-in |

**Decision record:** Next.js was considered and rejected. Its API routes are tied to the frontend, while our API has two clients (MCP and web). Server components add complexity a dashboard doesn't need, and it pulls toward Vercel. React Router v7, SvelteKit and NestJS were also considered; NestJS is too heavy for this size.

### 13.1 Repository layout (this repo)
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
│   ├── api/           # Hono API: sync endpoints, portal data, auth, billing webhooks, share pages
│   └── web/           # Vite + React portal (dashboard SPA)
├── examples/
│   └── demo-app/      # sample app with seeded personas, used for e2e tests of Refraction itself
├── docs/
├── IDEA_VALIDATION.md
└── PROJECT_PLAN.md
```

---

## 14. Roadmap and milestones

| Milestone | Scope | Exit criteria | Estimate |
|---|---|---|---|
| **M0: Spike** | Guarded browser + `refraction_act` + record → codegen → replay on `examples/demo-app`. Prove the "AI decides, Refraction records deterministically" loop in Claude Code. | One flow recorded by Claude Code and replayed green 10/10 times | 1–2 weeks |
| **M1: MCP core** | init, check_env, explore, flows CRUD and approve, record, run, classifier, local HTML report, guardrail layers 1–4, agent rule. Claude Code + Cursor. | Install → first green flow in under 15 min on 3 different sample apps (Next.js, Vite + React, one other stack); zero guardrail misses on a destructive-action test app | 4–6 weeks |
| **M2: Private beta** | 5–10 real users (vibe coders without QA). Heal flow. Codex support. Fixes. | ≥ 5 users with active flows after 2 weeks; ≥ 1 real bug caught per active user; collect price feedback | 3–4 weeks |
| **M3: Portal** | Auth, API keys, sync (metadata + opt-in evidence), runs, run detail, flows mirror, share links, retention job | Beta users sync runs; share links used by at least 3 users | 3–4 weeks |
| **M4: Public launch + billing** | Stripe, Free/Pro limits, landing page, docs, npm publish, MCP directory listings | First paying users | 2 weeks |

**Total to public launch: about 3–4 months** for 1–2 engineers.

### 14.1 After v1 (not committed)
- CI integration: a GitHub Action running the same generated specs against preview deploys
- Cloud AI features (credits): AI failure triage, "deep explore", flow suggestions from PR diffs
- Team tier
- Spec-driven flows: import acceptance criteria from Linear, Jira or GitHub issues
- More personas and roles tooling, data factories

---

## 15. Success metrics

| Metric | v1 target |
|---|---|
| Time from install to first green flow | < 15 min (median) |
| Activation: users with ≥ 3 active flows | ≥ 40% of installs that finish init |
| Week-4 retention: runs in week 4 / users active in week 1 | ≥ 30% |
| Share of runs started by the agent rule (not manually) | ≥ 50%, which shows the automatic shield works |
| Real bugs caught per active user per month | ≥ 1 |
| Flake rate of generated specs | < 3% |
| Guardrail incidents (destructive action performed) | **0** |
| Free → Pro conversion (after M4) | 2–5% |

---

## 16. Risks and mitigations

| Risk | Mitigation |
|---|---|
| TestSprite, Playwright's own agents or Momentic copy the angle | Win on experience for non-testers (plain-language flows, guardrails, agent self-check). Move fast and stay close to beta users. |
| Quality depends on the user's model (option A) | Strict tool schemas, rich structured outputs, good prompts. Deterministic codegen means the AI never writes test code directly. |
| Shared test-user state makes runs flaky | Reset command, flows clean up after themselves, 1 worker by default, flaky class |
| Guardrail false negatives (a dangerous action slips through) | Layered defense (network block catches what the action filter misses); a dedicated "evil" test app in CI for Refraction itself; conservative defaults |
| Guardrail false positives (blocks legitimate flows) | Per-step approval; clear "blocked by guardrail" messages; configurable keywords |
| Users never come back (no CI) | The agent rule is the trigger; measure agent-started runs; CI comes after v1 |
| Evidence contains personal or secret data | Evidence stays local by default; upload is opt-in; retention limits; signed URLs |
| Name or trademark conflict | Formal trademark search before M4 (see the checklist in IDEA_VALIDATION.md §1) |

---

## 17. Open questions

1. ~~**Portal API language and framework**~~ **Resolved (2026-11-22):** all TypeScript, with a Hono API and a Vite + React frontend (§13).
2. **Pricing number:** $15, $19 or $29 for Pro? Decide from M2 beta interviews.
3. **Dev server management:** should Refraction start the dev server if it isn't running, or only detect it? Recommendation: detect it in M1; starting it is optional, from config.
4. **Frameworks at launch:** Next.js and Vite + React for sure. Which third: Laravel/Blade, Django, or SvelteKit?
5. **npm package name and scope:** check availability (`refraction`, `@refraction/mcp`, `refraction-mcp`).
6. **Approval UX:** approve in chat only, or also through a local web UI (`refraction_report` page with Approve buttons)? Recommendation: chat in M1, local UI in M2.
