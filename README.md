<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo/refraction-lockup-on-dark-transparent.svg">
    <img alt="Refraction" src="docs/assets/logo/refraction-lockup-on-light.svg" width="360">
  </picture>
</p>

<p align="center">
  <b>QA for apps built with coding agents.</b><br>
  Refraction records your app's user flows in a real browser and turns them into Playwright tests
  you can read, without an LLM ever writing test code.
</p>

---

> **Status: early (M1 in progress).** The record → generate → replay loop works and is tested end
> to end. **Recording and running are guarded** (see [Guardrails](#guardrails)), flows are files you
> approve (see [Flows and approval](#flows-and-approval)), and every run says what kind of failure
> it found (see [What a run tells you](#what-a-run-tells-you)), with an HTML report to open, and
> `init`, `check_env` and `explore` set a project up. The web portal is **not built yet** (see the
> [roadmap](docs/PROJECT_PLAN.md#6-milestones)). Use dev or test environments only. Never point
> Refraction at a production app.

## What it does

You ask your coding agent (Claude Code, Cursor, Codex, …) to test a user flow, such as *"an admin
logs in and creates a draft invoice"*. The agent drives a real browser through Refraction's MCP
tools, step by step. Refraction records every action and generates a deterministic Playwright spec
from it:

```ts
// step:s3 Choose customer "Acme Corp", item "Consulting", amount 1,000,000
await page.getByRole('combobox', { name: 'Customer', exact: true }).selectOption('Acme Corp');
await page.getByRole('textbox', { name: 'Item' }).fill('Consulting');
await page.getByRole('spinbutton', { name: 'Amount' }).fill('1000000');
await expect(page.getByTestId('invoice-total')).toContainText('Rp 1.000.000');
```

- **The AI decides what to do; Refraction writes the code.** Locators come from Playwright's own
  `normalize()`, so the tests are stable and readable.
- **No LLM at run time.** A run is plain `playwright test`: same input, same result.
- **Secrets stay out of tests.** Logins use `{{persona.password}}` placeholders, and specs read
  passwords from a gitignored `.env.refraction`.
- **Tests live in your repo** as normal Playwright files under `tests/refraction/`.

The name comes from Templar Assassin's *Refraction* in Dota 2, which blocks incoming hits
automatically. Refraction blocks regressions before they ship.

## Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | **22 or newer** (we develop on 24) | Windows: install through [nvm-windows](https://github.com/coreybutler/nvm-windows). macOS/Linux: [nvm](https://github.com/nvm-sh/nvm). |
| pnpm | 12 | Comes from `corepack`; no separate install needed. |
| Git | any recent | |
| A coding agent with MCP | | Tested with **Claude Code**. |

About 400 MB of disk space is needed for dependencies plus Playwright's Chromium.

## Setup

### 1. Install Node.js and pnpm

**Windows (PowerShell):**
```powershell
winget install CoreyButler.NVMforWindows
```
Open a **new** terminal, then:
```powershell
nvm install 24
nvm use 24
corepack enable
```

**macOS / Linux:**
```bash
nvm install 24 && nvm use 24 && corepack enable
```

Check: `node -v` should show `v24.x` (or ≥ 22), and `pnpm -v` should print a version. The first
time, corepack may ask to download pnpm; answer yes.

### 2. Clone and install
```bash
git clone https://github.com/aryadhira/refraction.git
cd refraction
pnpm install
pnpm browsers   # downloads Playwright's Chromium
```

### 3. Build and test
```bash
pnpm test
```
This builds the MCP server (`packages/mcp/dist/index.mjs`) and runs all tests. The tests include an
end-to-end check that records two flows on the demo app through the MCP server and replays them
**10 times**. Expect all tests to pass (about 430 at the time of writing; the end-to-end ones take a few minutes).

## Try it with Claude Code

The repo includes a small invoices app (`examples/demo-app`) and a ready-made project that tests it
(`examples/demo-project`).

**1. Create the secrets file.** It's gitignored and holds the demo users' logins:

```powershell
# Windows
Copy-Item examples\demo-project\.env.refraction.example examples\demo-project\.env.refraction
```
```bash
# macOS / Linux
cp examples/demo-project/.env.refraction.example examples/demo-project/.env.refraction
```

**2. Start the demo app** and keep this terminal open:
```bash
pnpm demo
```
Open http://localhost:5173. You should see "Sign in to Demo Invoices". The demo users are
`admin@demo.test` / `admin-pass-123` and `member@demo.test` / `member-pass-123`.

**3. Register Refraction with Claude Code.** In a **second** terminal, from the demo project folder,
use the full path to your clone:
```powershell
cd examples\demo-project
claude mcp add refraction -- node D:\path\to\refraction\packages\mcp\dist\index.mjs
```
```bash
cd examples/demo-project
claude mcp add refraction -- node /path/to/refraction/packages/mcp/dist/index.mjs
```

**4. Ask Claude.** Run `claude` in that folder and try:

> Use Refraction to set up the admin login flow and a flow where the admin creates a draft invoice
> for Acme Corp (item Consulting, amount 1,000,000). Show me each flow and wait for my OK before
> you record it. Then run the flows.

Claude saves each flow as a draft and asks **you** to approve it (see
[Flows and approval](#flows-and-approval)). A Chromium window opens while Claude records. It starts blank and loads the login page once Claude
navigates. When it's done, look in `examples/demo-project/`:

- `.refraction/flows/*.yaml`: the flows you approved, in plain language
- `.refraction/recordings/*.json`: what was recorded
- `tests/refraction/_login.admin.setup.ts`: the generated login setup
- `tests/refraction/create-invoice.spec.ts`: the generated test

You can also run the generated tests directly:
```bash
npx playwright test --config tests/refraction/playwright.config.ts
```

## Using Refraction in your own app

Register the MCP server from your app's folder (step 3 above), start your dev server, and ask your
agent:

> Set up Refraction for this app.

or pick the **`setup`** prompt (Claude Code lists it among the slash commands, as
`/mcp__refraction__setup` or similar). The agent then:

1. asks you which test users your flows need (for example `admin` and `member`), and calls
   `refraction_init`. It detects your framework and dev server and writes `.refraction/config.yaml`,
   the `.gitignore` lines, an **empty** `.env.refraction` and a draft login flow per test user. It
   never overwrites a file and never installs anything; it tells you the commands to run instead
   (for example `npm install --save-dev @playwright/test` and `npx playwright install chromium`).
2. asks **you** to fill in `.env.refraction` with test accounts (no 2FA or CAPTCHA, never your own
   login). Don't paste passwords into the chat: Refraction never needs them there, tools only report
   whether each one is set, and it removes them from every page snapshot it shows the agent.
3. calls `refraction_check_env`, which lists what is still missing, in order, with the fix for each
   (dev server, Playwright, browsers, credentials, the login flow).
4. shows you each login flow to approve, records it, and checks that it really signs in.
5. offers the **agent rule**: a short block in `CLAUDE.md`, `AGENTS.md` or
   `.cursor/rules/refraction.mdc` that makes the agent re-run the affected flows after every feature.
   It is written only if you say so, and only between its own markers.

Then ask the agent to **propose flows** (or pick the **`propose-flows`** prompt). It calls
`refraction_explore`, which visits your running app by following its links only (it never clicks,
types or submits, never follows a logout or a destructive link, and lists risky buttons without
touching them), reads your code, and saves five to ten flows as drafts for you to approve.

After a change, the **`verify-feature`** prompt runs the affected flows and tells the agent what to do
with each result.

If you'd rather set it up by hand: install `@playwright/test`, create `.refraction/config.yaml` (see
[ARCHITECTURE §3.1](docs/ARCHITECTURE.md)), create `.env.refraction` with
`REFRACTION_<NAME>_USERNAME` and `REFRACTION_<NAME>_PASSWORD` (and gitignore it), then record the
login flow `_login.<name>` first.

Other MCP hosts (Cursor, Codex, …) should work with the same command (`node <repo>/packages/mcp/dist/index.mjs`,
stdio). Only Claude Code has been tested so far.

## Guardrails

While recording, Refraction refuses to do harm, in code, whatever the agent asks for. Details in
[ARCHITECTURE §2.3](docs/ARCHITECTURE.md) and [ADR-0020](docs/DECISIONS.md).

- **Hosts:** `base_url` must be `localhost`, `127.0.0.1`, `::1`, `*.localhost`, `*.local` or
  `*.test`. Add others with `guardrails.allowed_hosts` in `.refraction/config.yaml`, for dev or test
  environments only.
- **Network:** requests to payment, email, SMS and push providers are blocked, as are writes to
  unknown hosts, `DELETE` requests and writes to destructive paths such as `/checkout`.
- **Actions:** buttons and forms whose label or action looks risky ("Delete", "Pay", "Send",
  "Hapus", "Bayar", …) are not clicked. The agent gets a `BLOCKED` message and is told to ask you.
  If a flow really needs such a step, you can allow it when you approve the flow (see below).
- **Dialogs and downloads:** `confirm()` dialogs are dismissed (except the one a risky action you
  approved opens), downloads are not accepted.

`guardrails` and the rest of the config reject unknown keys, so a typo is an error, not a silently
disabled safety setting. The repo's `examples/destructive-app` is a deliberately dangerous app with
a request ledger; the test suite proves nothing forbidden reaches it.

## Flows and approval

A **flow** is a user journey in plain language: who does it, the steps, and what you expect to see.
It lives in your repo as `.refraction/flows/<id>.yaml`. Your agent proposes flows, but **you** decide
which ones Refraction records:

1. The agent saves a flow as a **draft** (`refraction_flow_save`) and shows it to you.
2. You approve it (`refraction_flow_approve`). If your tool supports it, it asks you directly: read
   the flow, tick the box and accept. Otherwise the agent shows you the flow and relays your reply;
   your words are stored in the file.
3. Only an approved flow can be recorded. Once its replay passes, it becomes **active**, and
   `refraction_run` runs active flows.

**Edits are noticed.** The approval stores a fingerprint of the steps and expectations. If anyone
changes them, by the agent, by you in an editor or by hand, the flow counts as a draft again until
you approve it again. Renaming a flow or changing its priority doesn't need a new approval.

**Risky steps.** If a flow has a step that does something risky, such as deleting an order, you
allow it when you approve: the agent lists that step in `approved_risky_steps`, and the prompt shows
it marked **RISKY**. Refraction then performs the risky action of that step on **one element** (and
accepts its confirmation dialog), and nothing else. Hosts, payment and email providers stay blocked.
Every risky action performed is listed when the recording finishes, so you can check it.

Flows that change data can't be replayed over and over yet (a reset hook comes later), so prefer
flows that clean up after themselves.

## What a run tells you

`refraction_run` runs your active flows and sorts every result into one of these classes, with a
plain-language reason, the failing step, and where the screenshots and trace are
(`.refraction/runs/<run id>/`):

| Class | It means | The agent should |
|---|---|---|
| `passed` | Every step passed | nothing |
| `bug` | The app no longer does what the flow expects (it shows expected and received) | fix the app and run again |
| `outdated` | The UI changed and an element can't be found any more; the flow is now **stale** | record the flow again (your approval still applies) |
| `env` | Not a test result: the dev server is down, the login failed, the app answered 5xx | tell you; change nothing |
| `flaky` | Failed, then passed on retry | tell you it is unstable |
| `guardrail_blocked` | A guardrail stopped an action, for example a button that now looks destructive | ask you |
| `unknown` | Refraction can't tell | read the reason, don't guess |

Generated files in `tests/refraction/` (the specs, the login setups, `_refraction.ts` and the
config) are **rewritten before every run** from your recordings, approvals and `config.yaml`: don't
edit them by hand. `_refraction.ts` applies the guardrails to the replay too, so a drifted button
can't delete anything, and records the evidence. Flows get one retry by default (`run: { retries: 1 }`
in the config). Known limit: an app that rewrites its whole page with `document.open()` drops the
in-page guard.

## Resetting data and the report

**`reset_command`.** If a flow changes data (it adds an invoice, deletes an order), running it twice
sees different data the second time. Put a command in `.refraction/config.yaml` that puts the app
back to a known state, for example `reset_command: npm run db:seed:test`. Refraction runs it from
your project folder before every run, before it records a flow, and again before every retry and
every repetition (`repeat_each`). If it fails, nothing is run and the result is `env`, with the
command's output. The command comes only from this file, never from the agent; `refraction_reset`
runs it on demand. Flows are not reset between each other, so make them clean up after themselves
or not depend on one another.

**The report.** Every run writes `report.html` into its folder under `.refraction/runs/`: one page
with the class of each flow, the failing step, what was expected and what was seen, the steps in
plain language and screenshots of the flows that did not pass. It needs no server, so you can send it
to someone. Ask your agent for it with `refraction_report`. Refraction keeps the last 20 runs
(`run: { keep_runs: 20 }`) and only ever deletes folders it made itself.

## MCP tools

| Tool | What it does |
|---|---|
| `refraction_init` | Sets the project up: detects the dev server, writes the config, an empty `.env.refraction`, `.gitignore` lines and draft login flows; the agent rule on request. |
| `refraction_check_env` | Lists what is still missing to record and run, in order, with the fix for each. |
| `refraction_explore` | Crawls the running app by its links only, never acting; returns a compact site map (full data in `.refraction/explore/latest.json`). |
| `refraction_flow_save` | Creates or updates a flow as a draft. Status and approval can't be set here. |
| `refraction_flow_list` | Lists flows with the status that counts, and why if a flow was edited after approval. |
| `refraction_flow_get` | One flow: steps, status, approval, whether it has a recording. |
| `refraction_flow_approve` | Asks **you** to approve a flow (host prompt, or a two-step chat confirmation). |
| `refraction_flow_delete` | Deletes a flow and the recording and spec generated for it. |
| `refraction_record_start` | Starts recording an **approved** flow (the login flow `_login.<persona>` first). Opens the browser and returns the steps and a snapshot. |
| `refraction_snapshot` | Accessibility snapshot of the current page, with element refs (`[ref=e7]`). |
| `refraction_act` | One action on a ref, for a step of the flow: `navigate`, `click`, `fill`, `select`, `check`, `uncheck`, `press`. |
| `refraction_expect` | Checks and records an expectation: `visible`, `hidden`, `text`, `value`, `count`, `url`. |
| `refraction_record_finish` | Writes the recording and spec, replays it once, headless, and moves the flow to active if it passes. |
| `refraction_record_abort` | Discards the current recording. |
| `refraction_run` | Runs the **active** flows with Playwright (`flow_ids`, `repeat_each`) and classifies each result. |
| `refraction_run_get` | Reads an earlier run by id: classes, failing steps, evidence paths. |
| `refraction_report` | The HTML report of a run (the latest by default): its path and a `file://` link. |
| `refraction_reset` | Runs the `reset_command` from the config now. |

## Development

| Command | What it does |
|---|---|
| `pnpm demo` | Runs the demo app on http://localhost:5173 |
| `pnpm test` | Builds the MCP server, then runs all Vitest tests |
| `pnpm lint` | Biome lint and format check |
| `pnpm format` | Biome auto-fix (code only; Markdown is excluded) |
| `pnpm typecheck` | TypeScript check for every package |
| `pnpm build` | Builds the MCP server bundle |

```
packages/
  core/      schemas (config, flows, recordings), secret placeholders, locator quality check
  browser/   Playwright session driven by snapshot refs; the recorder
  codegen/   recording → Playwright spec, login setup files, config
  runner/    runs Playwright and summarizes the JSON report
  mcp/       the MCP server (published as refraction-mcp later)
examples/
  demo-app/      Vite + React + Hono invoices app used to test Refraction
  demo-project/  a user-style project that tests the demo app
docs/            project plan, architecture, decisions (ADRs), analyses, plans, changelogs
```

This repo is built with a document-driven workflow for coding agents. Read [CLAUDE.md](CLAUDE.md)
before contributing. Every non-trivial change goes through an analysis, a plan and a changelog in
`docs/`.

## Troubleshooting

| Problem | Fix |
|---|---|
| The demo page is blank white | Open **http://localhost:5173** while `pnpm demo` is running. Opening `index.html` as a file is always blank. |
| `Port 5173 is in use` | Another `pnpm demo` is already running. Use it, or stop it first. |
| `Executable doesn't exist … ms-playwright` | Run `pnpm browsers`. |
| `Persona "admin" is not logged in yet` | Record the login flow first: id `_login.admin`, kind `login`. |
| `Missing secret: set REFRACTION_ADMIN_PASSWORD` | Create `.env.refraction` in the project folder (step 1 of "Try it"). |
| `No .refraction/config.yaml in …` | Start `claude` (and register the MCP server) from the project folder, not the repo root. |
| The replay fails because of old data | Restart `pnpm demo`; its data lives in memory and resets on restart. |
| `nvm` / `node` not found right after installing | Open a new terminal so it picks up the updated `PATH`. |

## Documentation

- [Project plan](docs/PROJECT_PLAN.md): purpose, scope, milestones
- [Architecture](docs/ARCHITECTURE.md): components, MCP tools, formats, tech stack
- [Decisions](docs/DECISIONS.md): ADR log
- [Brand](docs/assets/logo/README.md): logo, favicon, palette
