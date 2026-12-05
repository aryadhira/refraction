# Refraction — Decisions (ADR log)

> Ordered, append-only. New entries go at the end of the Log. Superseded entries keep their body;
> only their status changes. Managed via the `adr` skill.

## Index

| ADR      | Title                                                                             | Status   | Date       |
| -------- | --------------------------------------------------------------------------------- | -------- | ---------- |
| ADR-0001 | Document-driven agent workflow                                                    | Accepted | 2026-11-22 |
| ADR-0002 | Product name: Refraction                                                          | Accepted | 2026-11-22 |
| ADR-0003 | MCP first, for builders who use coding agents and have no QA                      | Accepted | 2026-11-22 |
| ADR-0004 | AI reasoning runs in the user's coding agent; no LLM calls in v1                  | Accepted | 2026-11-22 |
| ADR-0005 | Deterministic codegen from recordings; the AI never writes test code              | Accepted | 2026-11-22 |
| ADR-0006 | Local execution only; the agent rule is the trigger; no CI in v1                  | Accepted | 2026-11-22 |
| ADR-0007 | User-provided test personas; credentials stay local                               | Accepted | 2026-11-22 |
| ADR-0008 | Flow-based testing model                                                          | Accepted | 2026-11-22 |
| ADR-0009 | Guardrails enforced in code, in layers                                            | Accepted | 2026-11-22 |
| ADR-0010 | Portal: opt-in sync; monetize retention and sharing, no credits                   | Accepted | 2026-11-22 |
| ADR-0011 | All TypeScript in a pnpm monorepo                                                 | Accepted | 2026-11-22 |
| ADR-0012 | Portal stack: Hono API + Vite React SPA                                           | Accepted | 2026-11-22 |
| ADR-0013 | Brand identity: blade-check mark and Templar palette                              | Accepted | 2026-11-22 |
| ADR-0014 | Node support policy: minimum 22, develop on 24                                    | Accepted | 2026-11-22 |
| ADR-0015 | Toolchain: Biome, Vitest, tsc, tsdown, pnpm scripts                               | Accepted | 2026-11-22 |
| ADR-0016 | MCP TypeScript SDK v2                                                             | Accepted | 2026-11-22 |
| ADR-0017 | Locators come from Playwright AI-snapshot refs and normalize() (refines ADR-0005) | Accepted | 2026-11-22 |
| ADR-0018 | Personas log in through recorded login setup flows (refines ADR-0007)             | Accepted | 2026-11-22 |
| ADR-0019 | Prefer role locators over text-based normalize() results (refines ADR-0017) | Accepted | 2026-11-22 |
| ADR-0020 | Guardrail scope: network rules for unknown hosts, keyword scope, dialogs, strict config (refines ADR-0009) | Accepted | 2026-11-24 |
| ADR-0021 | Approval is a content hash plus how the user confirmed (refines ADR-0008, ADR-0009) | Accepted | 2026-11-25 |
| ADR-0022 | Flow files are the source of truth; a recording keeps a snapshot and a hash (refines ADR-0005) | Accepted | 2026-11-25 |
| ADR-0023 | Dialogs are accepted only inside a user-approved risky action (refines ADR-0020) | Accepted | 2026-11-25 |
| ADR-0024 | The run path goes through a generated support file, regenerated before every run (refines ADR-0005, ADR-0009) | Accepted | 2026-11-25 |
| ADR-0025 | Run-mode guard: in-page action check by approved target, network check in Node (refines ADR-0020, ADR-0021, ADR-0023) | Accepted | 2026-11-25 |
| ADR-0026 | Classification rules, evidence and the `unknown` class (refines ARCHITECTURE §2.5) | Accepted | 2026-11-25 |
| ADR-0027 | The reset command, the static HTML report and run retention (refines ADR-0007, ADR-0024) | Accepted | 2026-11-25 |
| ADR-0028 | Onboarding: what init writes, credentials never in chat or tool results, the agent rule block (refines ADR-0006, ADR-0007) | Accepted | 2026-12-05 |
| ADR-0029 | The explore contract: a GET-only crawl of found links, never acting (refines ADR-0009, ADR-0020) | Accepted | 2026-12-05 |
| ADR-0030 | Distribution: a public scoped npm package, published from M1 slice 5 | Accepted | 2026-12-05 |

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

### ADR-0014: Node support policy: minimum 22, develop on 24

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00002

**Context**
Refraction runs on users' machines through `npx`, so it must work on the Node versions developers
actually have. Node 20 reached end of life on 2026-04-30. Node 22 is supported until 2027-04-30,
Node 24 until 2028-04-30, and Node 26 until 2029-04-30.

**Decision**
`engines.node` is `>=22`. Development uses Node 24 (`.nvmrc`). The minimum rises to the next LTS
when the current minimum reaches end of life (22 → 24 in May 2027).

**Alternatives considered**

1. Minimum 24: simpler, but excludes beta users still on 22.
2. Keep "Node 20+": rejected; it's end of life.

**Consequences**
Avoid APIs that exist only in Node 24 or later, or feature-detect them. Plan the minimum bump around
launch.

### ADR-0015: Toolchain: Biome, Vitest, tsc, tsdown, pnpm scripts

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00002

**Context**
ADR-0011 picked TypeScript in a pnpm monorepo but left lint, format, test and build tooling open.

**Decision**

- **Biome v2:** lint and format, one root `biome.json`
- **Vitest:** unit and integration tests
- **`tsc --noEmit`:** typechecking
- **tsdown:** bundles only the published `packages/mcp` into ESM `dist/`. Internal packages export
  TypeScript source through workspace `exports` and have no build step.
- **Task running:** pnpm scripts (`pnpm -r`), no Turborepo for now.

**Alternatives considered**

1. ESLint + Prettier: rejected; slower and more configuration, and we have no plugin dependency that
   needs it.
2. A build step per package (tsc project references): rejected for now; more moving parts.

**Consequences**
If tsdown causes trouble, tsup is the fallback with the same config shape. Turborepo can be added if
build times grow.

### ADR-0016: MCP TypeScript SDK v2

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00002

**Context**
The MCP TypeScript SDK v2 (implementing the 2026-07-28 spec) is now the stable line. v1 still gets
patches but points users to v2.

**Decision**
The MCP server uses `@modelcontextprotocol/server` (v2) with `serveStdio`, and registers tools with
`registerTool` and Zod v4 object schemas. All logs go to stderr.

**Alternatives considered**

1. v1 (`@modelcontextprotocol/sdk`): rejected; it's the legacy line.

**Consequences**
The MCP package is ESM-only, and Zod v4 is used across `packages/core`.

### ADR-0017: Locators come from Playwright AI-snapshot refs and normalize() (refines ADR-0005)

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00002

**Context**
ADR-0005 requires deterministic codegen from recordings, and ARCHITECTURE §2.4 planned our own
locator generator. Since 1.59, Playwright has a public API for this: `ariaSnapshot({ mode: 'ai' })`
annotates elements with refs, `page.getByRef(ref)` resolves a ref, and
`locator.normalize().toString()` produces codegen-quality locator code. The private `_snapshotForAI`
that earlier tools used has been removed.

**Decision**
The agent picks elements by ref from Refraction's AI snapshot. Refraction acts on `getByRef(ref)` and
records `normalize().toString()` as the step's locator. Our own priority list (test id, role, label,
placeholder, text, CSS) becomes a **quality check** that flags fragile results (CSS or `nth`). It is
not a generator. Only public Playwright APIs are used.

**Alternatives considered**

1. Our own locator generator: rejected; it would reimplement Playwright codegen.
2. Private Playwright APIs: rejected; they've already broken other tools.

**Consequences**
Refraction depends on Playwright ≥ 1.59 (pinned to an exact version). Refs are valid only for the
latest snapshot, so every action returns a fresh snapshot. `testIdAttribute` must be the same when
recording and when running.

### ADR-0018: Personas log in through recorded login setup flows (refines ADR-0007)

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** analysis 00002

**Context**
Each persona must be logged in before its flows run, and credentials must never appear in specs or
recordings. Login forms differ widely (multi-step, custom components).

**Decision**
Each persona has a special login flow, `_login.<persona>`, recorded once with the normal recorder.
Fill steps reference secrets as placeholders (`{{persona.username}}`, `{{persona.password}}`), which
codegen emits as `process.env.REFRACTION_<PERSONA>_<FIELD>`. Login specs become a Playwright setup
project that saves `.refraction/.auth/<persona>.json`, and flow specs reuse that storage state.

**Alternatives considered**

1. Heuristic auto-login (find the email and password fields): rejected as the main mechanism because
   it's fragile. It may come later as a convenience that falls back to a recorded login.

**Consequences**
Setup includes one login recording per persona. The recorder must never store a resolved secret
value.

### ADR-0019: Prefer role locators over text-based normalize() results (refines ADR-0017)

- **Date:** 2026-11-22
- **Status:** Accepted
- **Source:** plan 00001 (M0 implementation)

**Context**
In M0, `normalize()` sometimes fell back to text-based locators built from concatenated text. A
`<select>` wrapped in its `<label>` became `getByLabel('CustomerChoose a customerAcme')`, which
breaks when the options change. A status region became `getByText('Invoice saved')`, so its text
assertion only restated its own locator. We also found that any aria snapshot (including
`locator.ariaSnapshot()`) invalidates the agent's refs.

**Decision**
1. Resolve the element handle and `normalize()` from the ref **before** any other aria snapshot.
2. Keep `normalize()`'s result if it's a test-id or role locator.
3. If it's text-based (`getByLabel`, `getByText`, `getByPlaceholder`, `getByAltText`, `getByTitle`,
   CSS), build `getByRole(role, { name, exact: true })` (or `getByRole(role)` when there's no name)
   from the element's accessible role and name. Use it if it matches exactly one element **and** that
   element is the same one.

**Alternatives considered**
1. Always use `normalize()` as is: rejected; it produced fragile and circular locators in M0.
2. Our own full locator generator: still rejected (ADR-0017).

**Consequences**
An extra `count()` and element comparison per text-based locator. Generated specs favour
`getByRole`. Role locators without a name (like `getByRole('status')`) are unique only while the
page has one such element; the "exactly one" check at record time and replay catches cases where
that stops being true.

### ADR-0020: Guardrail scope: network rules for unknown hosts, keyword scope, dialogs, strict config (refines ADR-0009)

- **Date:** 2026-11-24
- **Status:** Accepted
- **Source:** plan 00002 (analysis 00003)

**Context**
ADR-0009 fixed four guardrail layers but left the rules open to interpretation. Building them in M1
slice 1 raised four questions. A blocklist of known payment and email hosts doesn't stop a request to
a provider we haven't listed. A keyword filter applied to every click flags harmless navigation such
as a "Payments" link. Playwright silently dismisses `confirm()` dialogs when nothing handles them,
which hides what the app tried to do. And a typo in a guardrail setting must never disable it
silently. M0 also had no guardrail at all (the demo app's "Send invoice" button would have called
SendGrid).

**Decision**
1. **Network, two rules.** Requests to the seed blocklist of payment, email, SMS and push providers
   are aborted for every method. In addition, any request that is not GET, HEAD or OPTIONS to a host
   that is not allowed is aborted, so an unknown provider or webhook can't be reached. GETs to other
   hosts pass (fonts, CDNs). `DELETE`, and writes to risky paths (`delete`, `destroy`, `remove`,
   `purge`, `pay`, `payment(s)`, `checkout`, `purchase`, `transfer`, `withdraw`, `unsubscribe`),
   are aborted on any host. `guardrails.network_allow` exempts a host from the host rules only.
2. **Action filter scope.** Risky keywords (English and Indonesian, whole words with plural and
   "-ing" forms) apply to buttons, submit and button inputs, menu items, and anything that submits a
   form (including its action path). Pressing Enter in a field is judged as submitting its form.
   **Links** are judged only by host and risky URL path, never by their text.
3. **Dialogs are always dismissed** and reported to the agent. Accepting a dialog needs a recorded,
   user-approved step (later slice).
4. **Fail closed until approval exists.** A risky action in record mode is refused
   (`needs_approval`) and Refraction does not perform it. Approval is not part of any tool input
   the agent controls; the user-controlled path arrives with flow files.
5. **Strict config.** The root config, `guardrails` and `explore` reject unknown keys.
6. **Other limits.** Service workers are blocked, downloads are not accepted, WebSockets to hosts
   that are not allowed are closed, popups share the context and so the same rules.
7. **Explore** skips logout links and risky GET paths, and never clicks risky elements (built in a
   later slice; the engine returns `skipped` now).

**Alternatives considered**

1. Blocklist only, as in ADR-0009: rejected; it can't stop an unlisted provider.
2. Allow-list every request host: rejected; it breaks pages that load fonts, CDNs and analytics.
3. Keyword filter on all clicks, links included: rejected; false positives on navigation make the
   product unusable, and a link can only do harm through its URL, which we check.
4. Let the agent pass `approved_risky_steps` inline: rejected; the agent could approve its own risky
   steps.
5. Accept `confirm()` dialogs during recording: rejected for now; it would perform a destructive
   action the filter never saw.

**Consequences**
- A user whose real flow includes a risky-looking button can't record it until flow approval
  exists (slice 2). This is deliberate: the safe default comes first.
- A destructive same-origin write with a harmless label and path (a "Save" button posting to
  `/api/x`) can't be recognised by name. The user's review of each flow is the control, and the
  request rules still catch `DELETE`, risky paths and unknown hosts.
- Blocked navigations leave the page on a browser error page; the agent recovers by navigating.
- PWAs that need a service worker don't work under Refraction in v1.
- Tests use a destructive-action test app with a request ledger, plus a control test with no
  guardrails that proves the ledger sees every leak. The fake hosts it uses must not be on
  Chromium's HSTS preload list.
- Layers 1 to 4 apply to record mode now. Run mode (generated fixture) and explore mode follow in
  later M1 slices; until then `refraction_run` executes plain Playwright.

### ADR-0021: Approval is a content hash plus how the user confirmed (refines ADR-0008, ADR-0009)

- **Date:** 2026-11-25
- **Status:** Accepted
- **Source:** plan 00003 (analysis 00004)

**Context**
ADR-0008 says only user-approved flows are recorded, and ADR-0020 refuses every risky action until
the user can allow one. But the agent is the one calling Refraction's tools, so "the user approved"
needs a meaning stronger than the agent saying so. An agent can always call an approve tool itself,
and an agent with a shell can edit a file. The realistic risk is an over-eager agent, not a hostile one.

**Decision**
1. **Approval is stored with a hash of what was approved.** A flow file has a `status` and an
   `approval` block (`content_hash`, `approved_at`, `via`, `user_said?`, `approved_risky_steps`). The
   hash covers the persona, the kind, the preconditions and the steps with their expectations
   (`v1:sha256:…`), not the name, priority, description or source. The status that counts is
   computed on every read: a flow whose approval is missing or doesn't match its current content is a
   **draft**, whoever edited it and however.
2. **Only Refraction sets status and approval.** They can't be passed through any tool input.
3. **Confirmation, two paths.** When the host declares the MCP elicitation capability, the user is
   asked directly through the host (the 2025 push request or the 2026-07-28 multi-round-trip
   result), with the flow in plain language and the risky steps called out. The form needs a ticked
   box; accept alone is not an approval. When the host can ask, a confirmation passed by the agent is
   ignored. Otherwise the tool returns a one-time token (10 minutes, bound to the flow's content
   hash and risky steps) and a text to show the user; the agent calls again with the token and the
   user's own words, which are stored.
4. **Risky steps.** `approved_risky_steps` names steps where the user allows the risky action. An
   approved step allows risky actions on **one element** (the first used), plus the requests and the
   first dialog that action causes; hosts and providers (layers 1 and 2) are never lifted. Every
   risky action performed is saved in the recording and returned by `refraction_record_finish`, so
   the user can review it. Actions must name a step of the flow being recorded.
5. **Stale needs no new approval.** A `stale` flow whose hash still matches can be re-recorded.
   Editing steps or expectations (by any means) makes the flow a draft. Login flows follow the same
   rules until `init` smooths onboarding.

**Alternatives considered**

1. Chat only, one call: rejected; nothing stops an agent approving its own flows.
2. An out-of-band CLI the user must run: rejected; poor for non-testers and not agent-proof either.
3. Elicitation required: rejected; hosts without it, or with a broken prompt (reported for some Cursor
   versions), could never approve.
4. Step-level approval for any risky action tagged with the step: rejected; an agent could tag a
   different risky action with an approved step id.

**Consequences**
- The chat path is an honor system. It is auditable (the user's reply is stored) and the integrity
  guarantee holds either way: no edit survives an approval unnoticed.
- In the 2026 round-trip the user answers about the text shown in the first round; the tool re-reads
  the flow and refuses to store an approval if its hash changed in between.
- Elicitation behaviour in real hosts was verified against the SDK's own client in both eras, not in
  the hosts themselves; that check is manual (plan 00003).
- Flows that change data can't be replayed repeatedly until a reset hook exists (later slice).

### ADR-0022: Flow files are the source of truth; a recording keeps a snapshot and a hash (refines ADR-0005)

- **Date:** 2026-11-25
- **Status:** Accepted
- **Source:** plan 00003 (analysis 00004)

**Context**
In M0 a flow was passed inline by the agent and embedded in the recording. Users must review, edit
and approve flows in plain language (ADR-0008), and specs must stay regenerable from recordings
(ADR-0005) even if someone edits the flow afterwards.

**Decision**
Each flow is `.refraction/flows/<id>.yaml` (login flows are `_login.<persona>.yaml`), with the plain
language content, `status`, `priority`, `description`, `preconditions`, `source` and `approval`.
There is no stored `spec` path (it is derived from the id). The recording stays the source specs are
regenerated from: it keeps a snapshot of the flow it was made from, the `flow_hash` of that content,
and the risky actions performed. Refraction rewrites flow files with a fixed key order and does not
preserve hand-written comments; hand edits are detected by the hash.

**Alternatives considered**

1. The recording references the flow by id and codegen reads the YAML: rejected; regenerating a spec
   after a hand edit would silently change what the spec claims to test.
2. One file holding the text and the recorded locators: rejected; it mixes what the user reviews with
   generated locators.

**Consequences**
Flow content is stored twice (the file and the recording snapshot); the hash ties them together. M0
recordings have no flow file and are re-recorded. Unreadable flow files are listed with their error
and never crash a tool.

### ADR-0023: Dialogs are accepted only inside a user-approved risky action (refines ADR-0020)

- **Date:** 2026-11-25
- **Status:** Accepted
- **Source:** plan 00003 (analysis 00004)

**Context**
ADR-0020 dismisses every dialog, so an action the user approved, such as a Delete behind
`confirm("Delete?")`, could never complete.

**Decision**
While an approved risky action runs, the **first** dialog it opens is accepted. The recorder saves a
`dialog` entry before that action's entry, and codegen emits `page.once('dialog', (dialog) =>
dialog.accept());` before the action, so replay does the same. Every other dialog is still
dismissed, including a second dialog from the same action, so recording and replay agree.

**Alternatives considered**

1. Accept every dialog during recording: rejected; it would perform actions the filter never saw.
2. Keep dismissing: rejected; approved deletes would be untestable.

**Consequences**
Replay depends on the dialog appearing in the same place. A flow where one action opens several
confirmation dialogs needs one step per risky action.

### ADR-0024: The run path goes through a generated support file, regenerated before every run (refines ADR-0005, ADR-0009)

- **Date:** 2026-11-25
- **Status:** Accepted
- **Source:** plan 00004 (analysis 00005)

**Context**
Runs were plain `playwright test`, so they had no guardrails, no evidence and no way to tell failure
kinds apart. Specs live in the user's repo and must not depend on Refraction's packages (ADR-0006:
local files, nothing published yet). Playwright's JSON report only carries per-step results when the
spec uses `test.step`.

**Decision**
1. Refraction generates `tests/refraction/_refraction.ts` next to the specs. It carries a bundled
   copy of the guardrail engine, a Playwright fixture, the in-page guard script and the project's
   guardrails (baked in, so a plain `npx playwright test` behaves like a Refraction run). It is built
   at package build time from the same source as the rest of Refraction (`packages/support`) and the
   built source is committed, with a test that fails when it is stale. Its imports are only
   `@playwright/test`, `node:fs` and `node:path`.
2. Specs import `test` and `expect` from `./_refraction`, wrap each flow step in
   `step(id, text, body)` (a fixture, so the report knows the steps and each gets a screenshot) and
   use `acceptNextDialog()` for a dialog the user approved. They otherwise use the normal Playwright
   API.
3. Specs, setups, the support file and the config are **regenerated from recordings, flow approvals
   and the config before every run** and after every recording, and carry a `refraction-gen: N`
   marker. Hand edits of generated files are overwritten. A removed approval takes effect on the
   next run.
4. The run folder `.refraction/runs/<run id>/` holds `run.json` (the classified result),
   `playwright.json`, per-attempt `evidence/` and Playwright's `results/`. Run ids sort by time.
5. A pre-flight request to `base_url` precedes every run; if it fails, nothing is run and every flow
   is `env`. The generated config sets action and navigation timeouts (10 and 30 seconds) and
   retries from `run.retries` (default 1).

**Alternatives considered**

1. A runtime package the specs import (`@refraction/runtime`): rejected; needs publishing and adds a
   dependency to the user's repo.
2. Hand-copying the engine into a runtime file: rejected; two implementations of the rules drift.
3. Keep specs as plain Playwright and read only the report: rejected; no guardrails at run time and
   no step-level attribution.

**Consequences**
Generated files are not user-editable. The support file is a few tens of KB of bundled code in the
repo. A Playwright upgrade can change the report wording the classifier reads (ADR-0026).

### ADR-0025: Run-mode guard: in-page action check by approved target, network check in Node (refines ADR-0020, ADR-0021, ADR-0023)

- **Date:** 2026-11-25
- **Status:** Accepted
- **Source:** plan 00004 (analysis 00005)

**Context**
ADR-0020 and ADR-0021 define what record mode refuses and what the user may approve, but a replay
used the stock page. A drifted locator (a "Save" button that became "Delete") could click a risky
button. Wrapping `page` in a proxy or emitting a guarded call for every action would make specs
stop looking like Playwright.

**Decision**
1. **Actions** are judged inside the page, by a capture-phase listener installed in every frame
   (`click`, `auxclick`, `submit`, Enter in a field) that runs before the app's own handlers. It
   describes the real target (through the shadow DOM), runs the same `assessAction` as record mode
   and, for a risky action that is not approved, cancels the event and reports it. A block is a
   decision, not an exception: the test goes on and the class comes from the decision.
2. **Approval at run time is by target text** (`button "Delete order 7"`), not by step: the page
   can't know the step. The allowed targets are the recording's `risky_actions` whose step is still
   in the flow's current `approved_risky_steps`, listed in the spec as `test.use({ approvedRisky })`.
   Withdrawing the approval therefore blocks the action on the next run.
3. **Network** is judged in Node by `context.route` with the record-mode rules (hosts, providers,
   unknown-host writes, risky HTTP); WebSockets to other hosts are closed; service workers are
   blocked. Risky HTTP is allowed for 5 seconds after the page reports that an approved target was
   clicked, never for hosts or providers.
4. **Dialogs.** The fixture owns the only dialog handler: it dismisses and logs every dialog except
   the first one after `acceptNextDialog()`, which it accepts (refines ADR-0023: the spec calls
   `acceptNextDialog()` instead of registering `page.once('dialog')`, which would throw "already
   handled").

**Alternatives considered**

1. A Proxy over `page` and locators: rejected; fragile against Playwright internals.
2. Generated guarded calls per action: rejected; specs stop reading like Playwright and keyboard
   paths need more wrapping.
3. Network only: rejected; a drifted click would not be checked.

**Consequences**
- An app that rewrites its document with `document.open()` drops the guard's listeners (tested and
  documented). Mouse-down handlers that act before the click are not judged. A plain element with
  more than 80 characters of text is not judged by its text.
- The 5 second window is a heuristic; a flow that needs longer is a flow to split.

### ADR-0026: Classification rules, evidence and the `unknown` class (refines ARCHITECTURE §2.5)

- **Date:** 2026-11-25
- **Status:** Accepted
- **Source:** plan 00004 (analysis 00005)

**Context**
ARCHITECTURE §2.5 listed six classes and one-line rules. Building the classifier needed exact
rules, a decision for expectations on missing elements, and a way to avoid guessing.

**Decision**
A pure function (`classifyTest`, `packages/core`) turns Playwright's result plus the evidence
into a class, with a plain-language reason, the failing step, and expected and received values.
In this order:
1. `guardrail_blocked`: a blocked or approval-needed decision happened in the failing step.
2. `env`: the pre-flight failed; the login failed or the flow was skipped because of it (a login
   whose own expectation fails counts: the test user is the user's to prepare, ADR-0007); a missing
   secret; a connection error; a response of 500 or more in the failing step.
3. `flaky`: failed, then passed on a retry.
4. `outdated`: the failing step is an **action** whose locator was not found or is ambiguous.
5. `bug`: an **expectation** failed, whether the value differs or its element is missing, or an
   action found its element but could not use it (an overlay).
6. `unknown`: nothing matched, or Playwright reported no result. A seventh class on purpose:
   better than a guess that sends the agent the wrong way.

`outdated` flows become `stale` (their approval still applies, ADR-0021). Evidence per attempt:
steps with a JPEG screenshot each, guardrail decisions with their step, console and page errors,
failed requests, responses of 500 or more; the trace is kept on failure; no video. With
`repeat_each`, the first repetition that did not pass represents the flow.

**Alternatives considered**

1. An expectation on a missing element as `outdated`: rejected; everything before it worked, so
   something broke.
2. Guess a class for unmatched failures: rejected.
3. Record video on failure: rejected; the trace holds a replayable recording, video adds size.

**Consequences**
The rules read Playwright's error wording (`expect(…) failed`, `locator.click:`, `strict mode
violation`, `waiting for`, `locator resolved to`); tests use real messages and a Playwright upgrade
that changes them fails a test. Run-time reset, the HTML report and run retention follow in plan 3b.

### ADR-0027: The reset command, the static HTML report and run retention (refines ADR-0007, ADR-0024)

- **Date:** 2026-11-25
- **Status:** Accepted
- **Source:** plan 00005 (analysis 00006)

**Context**
ADR-0007 left test-user state to the user ("a reset strategy"). A flow that changes data could not be
run twice, and the replay that ends a recording ran on data the recording had already changed. Runs
needed something a person can open, and each run leaves a folder that nothing removes.

**Decision**
1. **`reset_command`** is a shell string in `.refraction/config.yaml`, run from the project root with
   the process environment, with a 2 minute timeout, in its own process group (killed as a group), and
   the last 8 KB of output kept. It comes from the config **only**: never from tool input, with the
   same trust as an npm script.
2. **When it runs:** once per run, after the pre-flight and before Playwright (a failure stops the
   run; every flow is `env`, with the command's output); before `refraction_record_start` for normal
   flows (not login flows), so a recording starts from the state every run starts from; on demand
   through `refraction_reset`; and, from the generated support file, before every **retry** and every
   **repetition after the first** (`testInfo.retry` and `repeatEachIndex`), which share a Playwright
   process with the first attempt. Flows are not reset between each other. A failed reset in the
   fixture surfaces as `Refraction reset command failed` and is classified `env`.
3. **The support file runs a command.** It gains one function using `node:child_process`, with the
   command baked in as a JSON string literal (quotes, backticks and template placeholders stay data).
   The imports of the support file are now `@playwright/test`, `node:fs`, `node:path` and
   `node:child_process`, enforced by a test.
4. **The report** is one static HTML file, `report.html`, written after every run into the run
   folder (and by `refraction_report`, which returns its path and a `file://` link; Refraction never
   opens a browser). It has no script and no network, a Content-Security-Policy that forbids both,
   and every piece of text from the app, Playwright or a flow is HTML-escaped. Screenshots are
   embedded only for flows that did not pass (the failing step's first) under an 8 MB cap; what was
   left out is stated.
5. **Retention:** `run.keep_runs` (default 20, 1 to 200). After each run the runner deletes older runs,
   and only folders directly under `.refraction/runs/` whose name is a run id **and** that contain a
   `run.json`, never the run just made. `adhoc`, files, look-alikes and symlinks are left alone.

**Alternatives considered**

1. A reset command per persona: rejected; one command that restores the app's data is what flows
   share, and per-persona reset is not needed yet.
2. Reset before every test: rejected for now; slow, and flows should not depend on one another.
3. Embedding every screenshot: rejected; a single file would grow to megabytes for passing flows.
4. A report with a small script for expanding sections: rejected; `<details>` does it without any
   script, which keeps the file safe to share.
5. Opening the report in the browser from the tool: rejected; a tool opening windows on the user's
   machine is surprising.

**Consequences**
- Refraction and a generated file execute a shell command from the user's config. It is shown in
  `refraction_reset` results, and a hung command that detaches on purpose is outside what it can stop.
  On Windows the process tree is stopped with `taskkill` (not tested on that platform).
- The fixture's reset uses `spawnSync` and stops only the shell on timeout, not its children.
- A report that is regenerated later reflects the flow names and steps as they are then.

### ADR-0028: Onboarding: what init writes, credentials never in chat or tool results, the agent rule block (refines ADR-0006, ADR-0007)

- **Date:** 2026-12-05
- **Status:** Accepted
- **Source:** plan 00006 (analysis 00007)

**Context**
The first thing a new user does is set the project up, through their coding agent. Setup touches the
user's repo, their dependencies, their test users' credentials and the instruction file their agent
reads every session. Doing too much (installs, overwriting files, asking for passwords in chat) would
be unsafe; doing too little leaves setup as manual as it was.

**Decision**
1. **`refraction_init` detects and writes, nothing else.** It detects the framework, package manager
   and dev script from `package.json` and decides `base_url` by probing which candidate URL answers
   (several answering: it asks; `base_url` input always wins; a host that is not allowed is refused).
   It writes only inside the project: `.refraction/config.yaml` (commented), the `.gitignore` lines
   (before `.env.refraction` exists), an `.env.refraction` with **empty** values (mode 600), and a
   draft `_login.<persona>` flow per persona. It **creates or appends, never overwrites**, and a second
   run changes nothing. It never installs packages, downloads browsers or starts the dev server: it
   returns the exact commands for the project's package manager.
2. **Credentials never pass through the agent.** The user fills `.env.refraction` themselves. Tools
   report only whether each variable is set. **Every tool result is kept free of credential values:**
   Playwright's AI snapshot shows the value of text and password fields, so the session redacts the
   persona's username and password from every snapshot and error message before it leaves
   (`[redacted secret]`). Prompts and the rule tell the agent never to ask for or type them.
3. **`refraction_check_env` is the onboarding contract.** It checks, in the order a new user hits them:
   config, allowed host, dev server, `@playwright/test` (from the project's own `node_modules`, at
   least 1.48), Chromium for Refraction's Playwright (recording) and for the project's (runs),
   credentials set per persona, and the login flow's status; `try_login` really signs in. It returns
   `ready`, the blockers in order with the exact fix for each, and a `next_step`. A missing browser
   in a run is classified `env`.
4. **The agent rule** is a fixed, versioned block between `<!-- refraction:start vN -->` and
   `<!-- refraction:end -->` in `CLAUDE.md`, `AGENTS.md` or `.cursor/rules/refraction.mdc` (a new
   `.mdc` gets `alwaysApply: true` frontmatter). It is written only when asked, into the target named
   or the single existing rule file; it is replaced in place when its version changes; nothing outside
   the markers is touched; broken markers are refused.
5. **Prompts** `setup` and `verify-feature` script the agent through onboarding and through checking a
   change; every argument is optional because hosts pass prompt arguments differently.

**Alternatives considered**

1. `init` installs `@playwright/test` and the browser: rejected; it edits `package.json` and downloads
   code without the user's own permission prompt.
2. Ask for test-user credentials in chat and write them for the user: rejected; they would reach the
   model provider and transcripts.
3. Create all three rule files: rejected; clutters repos with files for tools the user doesn't use.
4. `require.resolve` to find the project's Playwright: rejected; Node also searches `NODE_PATH` (pnpm
   sets it for scripts), which found Refraction's own copy instead of the project's.

**Consequences**
- The redaction fixes a leak that existed since M0: before it, the snapshot after typing the password
  carried the password to the agent. Tests now search every tool output for the credentials.
- Values shorter than four characters are redacted only where a snapshot shows a field's value.
- Traces of runs (local evidence) still contain filled values; uploading evidence (M3) must deal with
  that.
- Detection is a heuristic; the probe and the `base_url` input decide.

### ADR-0029: The explore contract: a GET-only crawl of found links, never acting (refines ADR-0009, ADR-0020)

- **Date:** 2026-12-05
- **Status:** Accepted
- **Source:** plan 00007 (analysis 00007, E1 from analysis 00003)

**Context**
The agent proposes better flows when it has seen the app, not only its code. Exploring means
visiting pages of an app that may delete, pay or send, as a signed-in user, with nobody watching.
It also has to produce something a model can read: real apps have hundreds of URLs.

**Decision**
1. **Never act.** `refraction_explore` only navigates to links it found (`a[href]`) and reads each
   page. It never clicks, types or submits, in the guarded session (network rules, dismissed dialogs,
   blocked downloads and service workers).
2. **Links not followed** (reported with the reason): logout links (by path or text, English and
   Indonesian), destructive GET paths (the guard's rule), downloads, other origins, non-HTTP links.
3. **Risky controls are listed, never touched:** each button and submit is judged with the same
   `assessAction` as recording and running, in explore mode, and shown with its reason; a form posting
   to a destructive path is marked.
4. **Bounded:** `explore.max_pages`, `max_depth` and `max_seconds` from the config (the tool may only
   lower the page limit); routes are collapsed by template (numbers, UUIDs and long hex become `:id`,
   query values are ignored), at most two samples each, the rest counted.
5. **Output:** a compact site map as the tool result (routes with title, heading, forms as field
   labels and submit, buttons, risky controls, tables; layout listed once; what was skipped; why it
   stopped), cut to about 24 KB, and the full data in `.refraction/explore/<id>.json` and
   `latest.json` (gitignored; the newest five kept). Credentials are redacted from both, string by
   string (ADR-0028).
6. **Proposing flows** stays with the agent and the user: the `propose-flows` prompt combines the map
   with the code, writes expectations from the code and the user's intent (not only from what the app
   shows today), marks risky steps, saves drafts, and approves only what the user confirms.

**Alternatives considered**

1. Click non-risky buttons to open menus and tabs (E2): deferred; harder to prove safe and much larger
   output.
2. Aria snapshots per page: rejected for the map; three to four times larger than the DOM summary on
   the demo app (analysis 00007).
3. Return everything in the tool result: rejected; does not fit a model's context on a real app.

**Consequences**
- A link that changes data behind an innocent path (for example `/jobs/run`) would be followed. The
  crawl only ever runs against the dev app (layer 1) and the rule is stated here.
- Apps that navigate with buttons and client-side routing show fewer pages (E1 sees only links).
- On the demo and test apps the map is small (about 690 tokens for 15 pages of the destructive app,
  235 for the demo app); real apps will be larger, which the budget and the file handle.

### ADR-0030: Distribution: a public scoped npm package, published from M1 slice 5

- **Date:** 2026-12-05
- **Status:** Accepted
- **Source:** discussion (2026-12-05, before the slice 5 analysis)

**Context**
Refraction runs on the user's machine (ADR-0006), so users must install it. Today that means cloning
the repo, installing pnpm, building, and registering `packages/mcp/dist/index.mjs`: a contributor's
setup, not a user's. npm publish was planned for M4, which would leave the M2 beta users on that
contributor setup, and would make the M1 exit criterion (install to first green flow in under 15
minutes) measure an install no real user will do.

**Decision**
1. The MCP server is published to the **public npm registry** as the scoped package
   **`@<scope>/refraction`**, where `<scope>` is the owner's npm user or organization (filled in when
   the package is first published).
2. Users install and register it with **one line**, without GitHub or a clone:
   `claude mcp add refraction -- npx -y @<scope>/refraction` (the same command form for other MCP
   hosts). Everything after that is the in-chat onboarding (ADR-0028).
3. **npm publish moves from M4 to M1 slice 5**, so the timed validation and the M2 beta use the real
   install. Only the publish moves: billing, the landing page, the docs site and the MCP directory
   listings stay in M4.
4. The package is the existing `packages/mcp` bundle (internal `@refraction/*` packages bundled, npm
   dependencies external); the repository and the other packages are not published.

**Alternatives considered**

1. Publish in M4 as planned: rejected; beta users and the timed validation would use a clone-and-build
   install that real users never do.
2. A private npm package: rejected; it needs a paid npm organization and an access token per user,
   which adds friction to the one-line install.
3. Install from GitHub (`npx github:…`): rejected; it needs access to the repo and builds on the
   user's machine.
4. Unscoped names (`refraction`, `refraction-mcp`): not chosen; the scope avoids name squatting
   issues and ties the package to its owner.

**Consequences**
- Slice 5 adds packaging work: the package name, version, license and README; checking that the bundle
  installs and runs from an empty folder on a clean machine; and a publish step (run by the owner).
- The published bundle is public code. Credentials, flows and specs are unaffected: they stay in the
  user's repo and machine (ADR-0006, ADR-0007).
- Still open for slice 5: the license, the update policy (`@latest` or not in the command), and
  whether the guardrail gate must pass before every publish.
- Closes PROJECT_PLAN §7 question 4 (package name), apart from filling in the scope.

## Revision history

| Date       | Change                                                                                  | Ref             |
| ---------- | --------------------------------------------------------------------------------------- | --------------- |
| 2026-11-22 | Initial ADR log: ADR-0001 … ADR-0012 from the idea validation and v1 decisions          | analysis 00001  |
| 2026-11-22 | Added ADR-0013 (brand identity)                                                         | changelog 00002 |
| 2026-11-22 | Added ADR-0014 … ADR-0018 (Node policy, toolchain, MCP SDK v2, locators, persona login) | analysis 00002  |
| 2026-11-22 | Added ADR-0019 (role locators preferred over text-based normalize() results) | plan 00001 |
| 2026-11-24 | Added ADR-0020 (guardrail scope refinements) | plan 00002 |
| 2026-11-25 | Added ADR-0021 (approval), ADR-0022 (flow files), ADR-0023 (approved dialogs) | plan 00003 |
| 2026-11-25 | Added ADR-0024 (generated support file), ADR-0025 (run-mode guard), ADR-0026 (classification) | plan 00004 |
| 2026-11-25 | Added ADR-0027 (reset command, HTML report, run retention) | plan 00005 |
| 2026-12-05 | Added ADR-0028 (onboarding, credentials out of chat and tool results, agent rule block) | plan 00006 |
| 2026-12-05 | Added ADR-0029 (the explore contract) | plan 00007 |
| 2026-12-05 | Added ADR-0030 (public scoped npm package, published from M1 slice 5) | discussion |
