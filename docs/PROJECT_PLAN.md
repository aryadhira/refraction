# Refraction — Project Plan

> Source of truth for goals, purpose and scope. Read at the start of every session.
> Design details live in [ARCHITECTURE.md](ARCHITECTURE.md); binding decisions in [DECISIONS.md](DECISIONS.md).

## 1. Purpose

Refraction is a **local MCP server that tests apps through their UI the way a QA engineer would**,
for people who build apps with coding agents and have no QA.

> Refraction turns your app's user flows into plain-language test scenarios, runs them safely with
> Playwright against your dev server, and makes your coding agent prove its feature works before
> it says "done". The portal keeps your history, evidence and shareable reports.

**Name and philosophy:** in Dota 2, Templar Assassin's _Refraction_ blocks incoming hits
automatically. Refraction blocks regressions the same way, during development and before the app
is deployed anywhere (ADR-0002).

### 1.1 Target user

- Solo builders and small teams who **build apps with coding agents** (Claude Code, Cursor, Codex,
  Windsurf, …)
- **No QA engineer**, and often no tests at all
- Not testing experts; they **won't read or maintain Playwright code**
- Their app runs on a **local dev server** (`localhost`) while they build

### 1.2 Core promise

1. "Tell me how your users use your app, or let me find out, and I'll turn it into tests you can read."
2. "Every time your agent finishes a feature, your flows are re-checked automatically."
3. "Nothing dangerous happens. Refraction never deletes, pays, or emails anyone for real."

## 2. Original idea

_The user's vision, recorded verbatim in intent. Only the user changes this section._

**Initial idea (2026-11-22)**

- Name inspired by Dota 2: an item or ability that automatically blocks enemy spells. The
  application should automatically block bugs before an app is deployed to production.
- **Purpose:** automated testing after development, by using the app's user interface the way a
  real QA engineer does. It explores the app, creates test scenarios, runs the suite and reports
  the result.
- **Design:** two separate kinds of work:
  - **AI work:** exploring the code or web pages, generating test scenarios and a test plan,
    collecting the app's selectors
  - **Deterministic automation:** Playwright test runs, report generation
- **Access:** a web portal, and local access through MCP tools that coding agents (Claude Code,
  Codex, Cursor, …) can use.
- **Workflow:** the user provides the app (a URL from the portal, or the code locally through MCP)
  → Refraction explores it → the user picks what to test → Refraction generates scenarios that the
  user reviews, edits and adds to → Refraction generates the test plan and selectors → runs
  Playwright → generates a report → the user sees run history in the portal, or asks their coding
  agent to show it.

**v1 refinements by the user (2026-11-22)**

- Build the **MCP for coding agents first**, with the angle "help people who build apps with
  coding agents, without QA, test their apps".
- The **web portal** shows generated scenarios, runs, evidence and reports per account (and maybe
  credits; monetization still to be validated).
- Refraction requires a **ready, authenticated test user** that the user prepares.
- No "E2E vs specific test" choice; testing is organised by **user flows**.
- The MCP must have **guardrails that prevent destructive actions**.
- **No GitHub Actions / CI**; Refraction works in the development phase, before the app is
  deployed to any server.

## 3. Goals

v1 goals:

1. From install to first passing flow in **under 15 minutes** on a typical Next.js or Vite app.
2. Flows a non-tester can read and confirm.
3. Generated tests that are **deterministic** (no LLM at run time) and live in the user's repo.
4. Zero destructive side effects during exploration and runs.
5. Failures **classified** clearly: real bug, outdated test, environment problem, or flaky.
6. A portal with run history, step-by-step evidence and shareable report links.

## 4. Non-goals

Deliberately cut from v1:

- CI/CD integration (GitHub Actions, GitLab) (ADR-0006)
- Testing deployed, staging or production URLs; cloud browsers; tunnels to localhost (ADR-0006)
- Server-side LLM calls, AI triage, credits (ADR-0004, ADR-0010)
- Mobile apps, visual regression, load or performance testing, API-only testing
- Automating signup, OAuth, SSO, 2FA or CAPTCHA (ADR-0007)
- A no-code test editor in the portal
- A separate selector database or catalog
- Team features (roles, seats, comments), SSO/SAML, self-hosted enterprise

## 5. Feature scope

### 5.1 User journey (v1)

1. **Install:** the user adds the MCP to their coding agent (one command or one config snippet).
2. **Init:** `refraction_init` (or the `setup` prompt) detects the framework and dev server URL, writes
   `.refraction/config.yaml`, the `.gitignore` lines, an empty gitignored `.env.refraction` and a draft
   login flow per persona, and (when asked) adds the agent rule to `CLAUDE.md`, `AGENTS.md` or
   `.cursor/rules/refraction.mdc`. It never installs or starts anything; it says what to run.
3. **Personas:** the user fills in test-user credentials in `.env.refraction` themselves (never in
   chat), approves and records each login flow; `refraction_check_env` lists what is still missing, in
   order, with the fix for each, and can check that each persona really signs in.
4. **Explore:** `refraction_explore` crawls the running app (as a persona, or signed out) in the
   guarded browser, following only links and never acting, and returns a compact map of routes,
   forms and risky controls. The agent also reads the codebase (the `propose-flows` prompt).
5. **Propose flows:** the agent proposes 5–10 critical flows in plain language, with expected
   outcomes taken from the code and UI (status `draft`).
6. **Review:** the user reads, edits, adds and approves flows (status `approved`).
7. **Record:** the agent performs each approved flow through Refraction's browser tools.
   Refraction records the actions and generates the Playwright spec (status `active`).
8. **Run:** `refraction_run` runs specs deterministically and returns classified results plus a
   local HTML report.
9. **Fix loop:** for a `bug`, the agent fixes the app. For `outdated`, it proposes a heal that the
   user confirms.
10. **Automatic re-check:** the agent rule makes the agent run the affected flows after every
    feature, before it says "done".
11. **Portal (optional):** with an API key, run summaries (plus evidence, if the user opts in) sync
    to the portal.

### 5.2 Feature → milestone map

| Feature                                                                                                                                               | Milestone |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Browser session (no guardrails), `refraction_act`, recorder → codegen → replay, persona login setup flows                                              | M0        |
| init, check_env, explore, flows CRUD and approve, record, run, classifier, local HTML report, guardrail layers 1–4, agent rule (Claude Code + Cursor), npm publish of the MCP server (ADR-0030) | M1        |
| Heal flow, Codex support, beta fixes                                                                                                                  | M2        |
| Portal: auth, API keys, sync, runs, run detail, flow mirror, share links, retention                                                                   | M3        |
| Billing (Free/Pro), landing page, docs, MCP directory listings                                                                                        | M4        |

### 5.3 Monetization (ADR-0010)

| Tier             | Price (initial guess, validate in M2) | Includes                                                                                                                       |
| ---------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Free**         | $0                                    | Full local MCP (unlimited local runs, local HTML report). Portal: 1 project, 7 days of history, metadata only, no share links. |
| **Pro**          | ~$15–29/mo                            | Unlimited projects, 90 days of history, evidence upload (storage cap, e.g. 5 GB), share links, flow version history, trends    |
| **Team** (later) | Per seat                              | Shared projects, roles, comments, longer retention                                                                             |

Principles: the local MCP is never crippled (it's the distribution channel); users pay for
convenience, memory and proof; no credits until there are cloud features that cost money.

## 6. Milestones

| Milestone                       | Status      | Scope                                                                                                                                                                                      | Exit criteria                                                                                                                                          | Estimate  |
| ------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| **M0: Spike**                   | Done (2026-11-24) | Monorepo scaffold, demo app with seeded personas, browser session + `refraction_act` + record → codegen → replay. Guardrails moved to M1 (analysis 00002). Prove "AI decides, Refraction records deterministically" in Claude Code. | One flow recorded by Claude Code and replayed green 10/10 times                                                                                        | 1–2 weeks |
| **M1: MCP core**                | In progress: slices 1 to 4 (guardrails; flow files and approval; guarded, classified runs with reset, report and retention; onboarding and explore) done; 5 (validation on sample apps, the timed install, and the first npm publish, ADR-0030) to go; plans in `docs/plans/`, split per analysis 00003 | Everything in §5.2 for M1                                                                                                                                                                  | Install → first green flow in under 15 min on 3 sample apps (Next.js, Vite + React, one other); zero guardrail misses on a destructive-action test app | 4–6 weeks |
| **M2: Private beta**            | Not started | 5–10 real users, heal flow, Codex support, fixes                                                                                                                                           | ≥ 5 users with active flows after 2 weeks; ≥ 1 real bug caught per active user; price feedback collected                                               | 3–4 weeks |
| **M3: Portal**                  | Not started | Portal v1 (see ARCHITECTURE §2.6–2.7)                                                                                                                                                      | Beta users sync runs; share links used by at least 3 users                                                                                             | 3–4 weeks |
| **M4: Public launch + billing** | Not started | Stripe, Free/Pro limits, landing, docs (npm publish moved to M1, ADR-0030)                                                                                                                                        | First paying users                                                                                                                                     | 2 weeks   |

Total to public launch: about 3–4 months for 1–2 engineers.

**After v1 (not committed):** CI integration (a GitHub Action running the same specs against
preview deploys); cloud AI features with credits (AI failure triage, "deep explore", flow
suggestions from PR diffs); Team tier; spec-driven flows from Linear, Jira or GitHub issues;
persona and data-factory tooling.

### 6.1 Success metrics

| Metric                                             | v1 target                          |
| -------------------------------------------------- | ---------------------------------- |
| Time from install to first green flow              | < 15 min (median)                  |
| Activation: users with ≥ 3 active flows            | ≥ 40% of installs that finish init |
| Week-4 retention                                   | ≥ 30%                              |
| Share of runs started by the agent rule            | ≥ 50%                              |
| Real bugs caught per active user per month         | ≥ 1                                |
| Flake rate of generated specs                      | < 3%                               |
| Guardrail incidents (destructive action performed) | **0**                              |
| Free → Pro conversion (after M4)                   | 2–5%                               |

### 6.2 Risks

| Risk                                                           | Mitigation                                                                                                       |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| TestSprite, Playwright's own agents or Momentic copy the angle | Win on experience for non-testers (plain-language flows, guardrails, agent self-check); stay close to beta users |
| Quality depends on the user's model (ADR-0004)                 | Strict tool schemas, rich structured outputs, good prompts; deterministic codegen (ADR-0005)                     |
| Shared test-user state makes runs flaky                        | Reset command, flows clean up after themselves, 1 worker by default, `flaky` class                               |
| Guardrail false negatives                                      | Layered defense; a dedicated "evil" test app in Refraction's own test suite; conservative defaults               |
| Guardrail false positives                                      | Per-step approval; clear "blocked by guardrail" messages; configurable keywords                                  |
| Users never come back (no CI)                                  | The agent rule is the trigger; measure agent-started runs; CI after v1                                           |
| Evidence contains personal or secret data                      | Local by default; upload opt-in; retention limits; signed URLs                                                   |
| Name or trademark conflict                                     | Formal trademark search before M4 (§7)                                                                           |

## 7. Open questions

1. **Pricing number:** $15, $19 or $29 for Pro? Decide from M2 beta interviews.
2. **Dev server management:** detect only, or also start the dev server? Recommendation: detect in
   M1; starting it is optional, from config.
3. **Frameworks at launch:** Next.js and Vite + React for sure. Which third: Laravel/Blade, Django
   or SvelteKit?
4. **npm package name and scope:** decided: the public package `@<scope>/refraction`, published
   from M1 slice 5 (ADR-0030); the scope is the owner's npm user or organization.
5. **Approval UX:** chat only, or also a local web UI with Approve buttons? Recommendation: chat in
   M1, local UI in M2.
6. **Launch checklist for the name:** trademark search (USPTO, WIPO Global Brand Database, local
   office); domain (`.dev`/`.io` or a variant); npm scope; social handles.

## Revision history

| Date       | Change                                                                                                                                                       | Ref                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| 2026-11-22 | Initial project plan from the original idea, validation and v1 decisions; split from the root `PROJECT_PLAN.md` into PROJECT_PLAN / ARCHITECTURE / DECISIONS | analysis 00001, ADR-0001 … ADR-0012 |
| 2026-11-22 | M0 status: automated proof passing, manual demo pending; guardrails moved from M0 to M1 | analysis 00002, plan 00001 |
| 2026-11-24 | M0 status: Done (automated 10/10 proof and manual Claude Code demo) | plan 00001, changelog 00003 |
| 2026-11-24 | M1 split into five slices (guardrails, flow model, run path, onboarding and explore, exit validation); slice 1 done | analysis 00003, plan 00002 |
| 2026-11-25 | M1 slice 2 done: flow files, lifecycle and user approval | analysis 00004, plan 00003 |
| 2026-11-25 | M1 slice 3a done: run-mode guard, evidence, classifier, run storage | analysis 00005, plan 00004 |
| 2026-11-25 | M1 slice 3b done: reset hook, HTML report, run retention | analysis 00006, plan 00005 |
| 2026-12-05 | M1 slice 4a done: onboarding (`init`, `check_env`, prompts, agent rule); §5.1 steps 2 and 3 as built | analysis 00007, plan 00006 |
| 2026-12-05 | M1 slice 4b done: `refraction_explore` and the `propose-flows` prompt | analysis 00007, plan 00007 |
| 2026-12-05 | npm publish moved from M4 to M1 slice 5; package `@<scope>/refraction`, public, one-line `npx` install; §7 question 4 closed | ADR-0030 |
