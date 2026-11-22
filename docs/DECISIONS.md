# Refraction — Decisions (ADR log)

> Ordered, append-only. New entries go at the end of the Log. Superseded entries keep their body;
> only their status changes. Managed via the `adr` skill.

## Index

| ADR | Title | Status | Date |
|---|---|---|---|
| ADR-0001 | Document-driven agent workflow | Accepted | 2026-11-22 |
| ADR-0002 | Product name: Refraction | Accepted | 2026-11-22 |
| ADR-0003 | MCP first, for builders who use coding agents and have no QA | Accepted | 2026-11-22 |
| ADR-0004 | AI reasoning runs in the user's coding agent; no LLM calls in v1 | Accepted | 2026-11-22 |
| ADR-0005 | Deterministic codegen from recordings; the AI never writes test code | Accepted | 2026-11-22 |
| ADR-0006 | Local execution only; the agent rule is the trigger; no CI in v1 | Accepted | 2026-11-22 |
| ADR-0007 | User-provided test personas; credentials stay local | Accepted | 2026-11-22 |
| ADR-0008 | Flow-based testing model | Accepted | 2026-11-22 |
| ADR-0009 | Guardrails enforced in code, in layers | Accepted | 2026-11-22 |
| ADR-0010 | Portal: opt-in sync; monetize retention and sharing, no credits | Accepted | 2026-11-22 |
| ADR-0011 | All TypeScript in a pnpm monorepo | Accepted | 2026-11-22 |
| ADR-0012 | Portal stack: Hono API + Vite React SPA | Accepted | 2026-11-22 |
| ADR-0013 | Brand identity: blade-check mark and Templar palette | Accepted | 2026-11-22 |

## Log

### ADR-0001: Document-driven agent workflow

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** discussion (adopted from the odysseus project)

**Context**
Most of the work on Refraction is done by coding agents across many sessions. Without a shared
record, each fresh session re-derives context, and decisions drift.

**Decision**
Non-trivial work follows analysis → plan → implementation → close-out, with pauses for the user
after analysis and after the plan (see `CLAUDE.md`). Analyses, plans and changelogs live in
`docs/` with sequential file names. Decisions are ADRs in this file. Core docs
(`PROJECT_PLAN.md`, `ARCHITECTURE.md`, `DECISIONS.md`) are read at the start of every session.
All these documents are written through skills in `.claude/skills/`.

**Alternatives considered**
1. Ad-hoc docs and commit messages only: rejected; context gets lost between sessions.
2. An external tracker (Linear, Notion): rejected; agents can't read it as easily as repo files.

**Consequences**
More writing per change, in exchange for continuity and reviewable decisions. Trivial changes skip
the workflow.

### ADR-0002: Product name: Refraction

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
The working name "Linken Sphere" (a Dota 2 item that blocks targeted spells) is already the name of
a commercial anti-detect browser that threat-intelligence firms associate with fraud. That would
hurt search results, trust in security reviews, and could cause trademark trouble.

**Decision**
The product is called **Refraction**, after Templar Assassin's Dota 2 ability that blocks incoming
hits. The GitHub repo is `aryadhira/refraction`.

**Alternatives considered**
1. Spellward, Spellshield, Echoshell, Wardstone: clean but not chosen.
2. Truesight: conflicts with BMC TrueSight (IT monitoring).
3. Bulwark, Aegis, Sentry, Sentinel: crowded or close to big companies in the market.

**Consequences**
A formal trademark search and the domain, npm and social handles are still to do before public
launch (PROJECT_PLAN §7).

### ADR-0003: MCP first, for builders who use coding agents and have no QA

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
The idea had two entry points (web portal and MCP) and no clear first customer. "AI generates
Playwright tests from a URL" is already a commodity (Playwright Test Agents, TestSprite, Momentic).

**Decision**
The first product is an **MCP server** for people who build apps with coding agents and have no QA.
The portal is secondary: history, evidence and sharing (ADR-0010).

**Alternatives considered**
1. Portal first (paste a URL): rejected; it needs deployed apps, cloud browsers and tunnels, and it
   competes head-on with funded players.
2. Both at once: rejected; too much scope for v1.

**Consequences**
The experience inside the coding agent is the product. Everything users review must be plain
language, because they won't read Playwright code.

### ADR-0004: AI reasoning runs in the user's coding agent; no LLM calls in v1

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
Exploration, flow proposals and choosing actions need an LLM. Refraction can either call one itself
or let the host coding agent do the reasoning.

**Decision**
v1 makes **no LLM calls**. Refraction's MCP tools provide structured data, instructions, prompts and
guardrails. The host agent (Claude Code, Cursor, Codex, …) does the reasoning with the user's own
model.

**Alternatives considered**
1. Server-side LLM with Refraction's API key: rejected for v1; it needs credits, billing and abuse
   protection from day one. It's planned later as paid cloud features.

**Consequences**
About $0 AI cost per user; fast to ship. Quality depends on the user's model, which is mitigated by
strict tool schemas, rich outputs and deterministic codegen (ADR-0005). Copying the product is
easier, so the moat is the workflow, guardrails and experience.

### ADR-0005: Deterministic codegen from recordings; the AI never writes test code

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
LLM-written test code is often flaky and needs 15–30% rework. Users won't fix test code.

**Decision**
While recording, the agent chooses actions through `refraction_act` and `refraction_expect`.
Refraction captures each action with a robust locator and **generates the Playwright spec
deterministically**. Specs are committed to the user's repo and replayed once before a flow becomes
active. No LLM runs during test runs.

**Alternatives considered**
1. The LLM writes spec files directly (Playwright Generator style): rejected; non-deterministic and
   fragile.
2. A separate selector-collection phase and catalog: rejected as over-engineering.

**Consequences**
Codegen and the locator strategy become core Refraction code. M0 exists to prove this loop works.

### ADR-0006: Local execution only; the agent rule is the trigger; no CI in v1

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
The user wants Refraction to work in the development phase, before the app is deployed anywhere.
Without CI, tests only run when someone remembers to ask, which risks churn.

**Decision**
The browser and Playwright run on the user's machine against the local dev server. There is no CI
integration and no testing of deployed URLs in v1. During `init`, Refraction (with consent) adds an
**agent rule** to `CLAUDE.md`, `AGENTS.md` or `.cursor/rules` so the coding agent re-runs the
affected flows before saying a feature is done. Specs are plain Playwright files in the repo.

**Alternatives considered**
1. A GitHub Action gate against preview deploys: deferred to after v1.
2. Cloud browsers with tunnels to localhost: rejected; complex and a security burden.

**Consequences**
No infrastructure to reach user apps. Adding CI later is a small step because specs already live in
the repo. "Share of runs started by the agent rule" is tracked as a key metric.

### ADR-0007: User-provided test personas; credentials stay local

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
Authentication (signup, OAuth, SSO, 2FA, CAPTCHA) is the hardest part of UI test automation.

**Decision**
The user prepares ready test users. Refraction supports several named **personas** per project,
configured in `.refraction/config.yaml`, with credentials in the gitignored `.env.refraction`.
Credentials and storage states never leave the machine. The documented rule is no 2FA and no
CAPTCHA for test users in development.

**Alternatives considered**
1. Automating signup and OAuth: rejected for v1; fragile and out of scope.

**Consequences**
Runs need a reset strategy for test-user state (`reset_command`, flows that clean up after
themselves, 1 worker by default).

### ADR-0008: Flow-based testing model

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
Asking users to choose between "end-to-end" and "specific" tests doesn't match how they think about
their app.

**Decision**
The unit of testing is a **user flow**: persona + ordered steps + expected outcomes, in plain
language, stored as YAML in `.refraction/flows/`. Flows move through `draft → approved → active →
stale`, and only user-approved flows are recorded. "Run all active flows" is the regression suite.

**Alternatives considered**
1. E2E vs specific test types: rejected; not how users think.

**Consequences**
The flow schema (in `packages/core`) is central and shared by the MCP and the API. Expectations come
from the code and the user's confirmation, which is how Refraction avoids accepting the app's current
bugs as expected behaviour.

### ADR-0009: Guardrails enforced in code, in layers

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
Exploration agents click things. Even on localhost, an app can delete data, charge live payment
keys or send real emails.

**Decision**
Guardrails are enforced by Refraction's browser and network layer, not by prompts. There are four
layers: a host allowlist (local hosts by default), a network block on payment, email, SMS and push
APIs, an action filter for risky keywords and HTTP methods (never in explore, per-step approval in
record and run), and limits. Every decision is logged as evidence. Only the user can loosen
guardrails, through config.

**Alternatives considered**
1. Prompt-only guardrails: rejected; the agent can ignore them.

**Consequences**
Guardrails only cover Refraction's own browser, so Refraction's tools must be the easiest path for
the agent. Refraction's own test suite includes a destructive-action test app.

### ADR-0010: Portal: opt-in sync; monetize retention and sharing, no credits

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00001

**Context**
With the AI running in the user's agent (ADR-0004), Refraction's costs are storage and hosting,
not tokens. Evidence from local apps may contain personal or secret data.

**Decision**
The local MCP works fully offline with no account. The portal adds history, evidence, trends and
share links. Syncing is opt-in; evidence upload is a separate opt-in; credentials and source code are
never synced. Pricing is Free (1 project, 7 days, metadata only) and Pro (~$15–29/mo: unlimited
projects, 90 days, evidence, share links). There are no credits in v1.

**Alternatives considered**
1. Credits per run or exploration: rejected for v1; confusing, and nothing costs money per run yet.

**Consequences**
Price to be validated in the M2 beta. Credits may come later with cloud AI features.

### ADR-0011: All TypeScript in a pnpm monorepo

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** discussion

**Context**
Playwright is Node-native, generated specs are TypeScript, and MCP servers are installed with `npx`.
The user is strongest in Go.

**Decision**
Everything is TypeScript (Node 20+) in one pnpm workspace: `packages/*` (core, browser, codegen,
runner, sync, mcp) and `apps/*` (api, web). Zod schemas in `packages/core` are shared by the MCP and
the API. The MCP uses the official MCP TypeScript SDK.

**Alternatives considered**
1. Go MCP server: rejected; it would still need Node for Playwright.
2. Go portal API: rejected; it would duplicate the flow schema in two languages.

**Consequences**
One language and toolchain. Lint, format and test tooling is to be chosen in the M0 analysis.

### ADR-0012: Portal stack: Hono API + Vite React SPA

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** discussion

**Context**
The portal API has two clients (the MCP sync client and the web app). The web app is mostly a
logged-in dashboard with no SEO needs, except for public share pages.

**Decision**
- API: Hono on Node, with `@hono/zod-validator` and the Hono RPC client
- Frontend: Vite + React, TanStack Router + Query, Tailwind + shadcn/ui
- Share pages: server-rendered HTML from the API
- Database layer: Drizzle on Postgres (Neon)
- Auth: Better Auth
- Billing: Stripe
- Hosting: Railway or Fly.io for the API, Cloudflare Pages for the SPA, R2 for evidence

**Alternatives considered**
1. Next.js: rejected; API tied to the frontend, server components add complexity, pulls toward Vercel.
2. React Router v7 / Remix, SvelteKit: rejected; no clear benefit for this shape.
3. NestJS: rejected; too heavy for this size.

**Consequences**
Two deploys (API and static SPA). One typed contract from the API to both clients.

### ADR-0013: Brand identity: blade-check mark and Templar palette

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** discussion

**Context**
Refraction needs a logo and favicon before the portal, docs and npm listing exist. The name comes
from Templar Assassin's Refraction ability (ADR-0002), and the mark should also say what the
product does: test apps and show that they pass.

**Decision**
The logo is the **blade check**: two psi-blade crystals (a short one and a long one) meeting at a
sharp vertex to form a ✓, tilted with the long blade at about 35°, plus a small sparkle. The palette
is taken from Templar Assassin's colours: psi magenta `#E046C8` (primary), blade glow `#FF8AF0`,
psionic violet `#8B3FC4`, void plum `#1E1024`, lavender, and a gold-trim accent. No game artwork is
used. The asset set lives in `docs/assets/logo/` (see its README) and is generated by scripts in
`docs/assets/logo/_build/`.

**Alternatives considered**
1. Deflect shield: generic security look; weak at small sizes.
2. Refraction charges (a ring of charges): strong meaning, less distinctive than the blade.
3. Refracted R monogram: letter marks are less ownable.
4. A blade with a browser window, `</>` brackets or a cursor: busier and more generic than the check.

**Consequences**
Portal UI accents should use this palette. The wordmark is live text in Inter; convert it to
outlines before external use. Recolouring or redrawing the mark needs a new ADR.

## Revision history

| Date | Change | Ref |
|---|---|---|
| 2026-11-22 | Initial ADR log: ADR-0001 … ADR-0012 from the idea validation and v1 decisions | analysis 00001 |
| 2026-11-22 | Added ADR-0013 (brand identity) | changelog 00002 |
