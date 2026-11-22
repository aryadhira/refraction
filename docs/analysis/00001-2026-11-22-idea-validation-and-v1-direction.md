# Analysis 00001: Idea validation and v1 direction

- **Date:** 2026-11-22
- **Status:** Reviewed
- **Type:** research
- **Related:** ADR-0002 … ADR-0012

> This analysis predates the analysis template, so its sections follow the original validation
> write-up. The outcomes of the review with the user are in "Discussion outcomes" at the end.
> Tone: deliberately critical.

---

## TL;DR

| Question                              | Answer                                                                                                                                                                                                                                                                                             |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Can you build it?**                 | **Yes.** Every building block exists today: Playwright, Playwright MCP, LLMs that can drive a browser, and MCP for coding agents. A solid MVP is a 2–4 month job for a small team.                                                                                                                 |
| **Is the idea new?**                  | **No.** The workflow you describe (explore → scenarios → plan → Playwright → report) is close to what **Playwright's own Test Agents** do for free, what **TestSprite** sells as an MCP server for coding agents, and what **Momentic, QA Wolf, Bug0, QA.tech, Autosana** and others sell as SaaS. |
| **Is it a good business as written?** | **Not yet.** As written, it's a feature list with no wedge. You need to pick _one_ customer and _one_ sharp promise.                                                                                                                                                                               |
| **Biggest risks**                     | (1) The local/MCP mode is commoditized. (2) The **"test oracle" problem**: AI that learns from your current app turns today's bugs into tomorrow's expected behavior. (3) Auth, test data and environment access are where these products actually live or die.                                    |
| **Verdict**                           | Build it, but re-scope it: **a CI/PR regression gate that runs automatically**, with the MCP as a free way to get users and the portal as the paid product. Details below.                                                                                                                         |

---

## 1. The name: decided, it's **Refraction**

**Why the working name was dropped.** The project started as "Linken Sphere", after the Dota 2 item that blocks targeted spells automatically. That name already belongs to a commercial anti-detect browser, sold since about 2017 for multi-accounting. Threat-intelligence firm Recorded Future has profiled it as a tool [cybercriminals use to get around anti-fraud systems](https://www.recordedfuture.com/research/linken-sphere-profile). Keeping it would have meant fraud tooling in search results, a red flag in customers' security reviews, and possible trademark trouble.

**Why Refraction.** In Dota 2, Templar Assassin's _Refraction_ blocks a set number of incoming hits. It keeps the original idea (block the hit automatically, before it lands) as an ordinary English word. Valve didn't invent the word, and a quick web search found no software or devtools product using it.

**Names considered and rejected:**

- **Truesight:** collides with BMC's TrueSight IT-monitoring product.
- **Bulwark:** used by several security companies.
- **Aegis, Sentry, Sentinel:** crowded, or close to big companies in our market.
- Shortlisted alternatives: Spellward, Spellshield, Echoshell and Wardstone.

**Still to do before public launch:**

- [ ] Trademark search (USPTO, the WIPO Global Brand Database, and the local trademark office) for software and testing services
- [ ] Secure the domain (`.dev` or `.io`, or a variant such as `refraction.dev` or `userefraction.com`), the npm package or scope, and the social media handles
- [x] GitHub repo: `aryadhira/refraction`

---

## 2. Market reality: it's crowded

### 2.1 Free and open source: your real floor

- **Playwright Test Agents** (Microsoft, since v1.56): three built-in agents, **Planner** (explores the app and writes a Markdown test plan), **Generator** (turns the plan into Playwright tests) and **Healer** (runs the tests and fixes failing ones). They install with `npx playwright init-agents` and already run inside Claude Code as `.claude/agents` files. ([docs](https://playwright.dev/docs/test-agents))
- **Playwright MCP**: any coding agent can already drive a browser.

➡️ **What this means:** a developer using Claude Code or Cursor can do roughly 70% of your "local MCP" workflow **today, for free**, with Microsoft-maintained tools. Your MCP mode can't charge for _generating tests_. It can only charge for what happens _after_: history, scheduled runs, CI gating, triage, team visibility.

### 2.2 Direct paid competitors

| Product                                                                   | Positioning                                                                                                         | Price signal                                                         | Overlap with you                                                                       |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **TestSprite**                                                            | MCP server for Claude Code, Cursor and Windsurf: plans, generates, runs, reports, and sends fixes back to the agent | Free tier; ~$19–69/mo                                                | **Very high.** Almost exactly your MCP path.                                           |
| **Momentic**                                                              | AI-native testing; in Sep 2026 launched "Mo", with exploration, bug-bash and reproducer agents for web and mobile   | $15M Series A (Nov 2025)                                             | High. Well funded, moving fast.                                                        |
| **QA Wolf**                                                               | Managed AI + human QA, guarantees 80% E2E coverage, outputs Playwright                                              | High-touch, $$$                                                      | Medium. Sells to bigger customers.                                                     |
| **Bug0**                                                                  | AI QA; Studio (self-serve) plus a managed tier                                                                      | $250/mo Studio, $2,500/mo managed                                    | High                                                                                   |
| **Octomind**                                                              | AI E2E tests, outputs standard Playwright                                                                           | $89–299/mo; **one source says it announced a shutdown (unverified)** | High. If the shutdown is real, take it as a warning about margins and differentiation. |
| **QA.tech, Autosana, Checksum, testRigor, mabl, Testim, Canary (YC W26)** | Different angles: exploratory UX, mobile, backend-aware, no-code                                                    | Various                                                              | Medium–high                                                                            |

### 2.3 What the market tells you

1. **Demand is real.** Investors are funding it, and test maintenance is the pain teams mention most often.
2. **"AI writes Playwright tests" is no longer a differentiator.** It's the price of entry.
3. **Retention comes from maintenance, not generation.** Generating tests is a one-time wow. Keeping them green and trustworthy for months is what people pay for every month.
4. **Exporting standard Playwright code is good for adoption and bad for lock-in.** Octomind made the same bet. Your moat has to be the _ongoing service_, not the code.

---

## 3. Your design, piece by piece

### ✅ What's right

**1. Splitting AI work from deterministic work. This is your best decision.**

- AI does exploration, scenario writing, planning and locator discovery. That's expensive, slow and non-deterministic, and you run it rarely.
- Playwright does execution and reporting. That's cheap, fast and repeatable, and you run it on every PR.
- This gives you **good margins** (no LLM tokens on each run), **trust** (a run either passes or fails, no AI mood swings) and **portability**.
- Hold this line strictly: **no LLM on the hot path of a test run.** The only exception is optional failure triage _after_ a run fails.

**2. Human review of scenarios.** That's correct, and it's also how you deal with the oracle problem (§4.1). Keep it.

**3. Two entry points (portal + MCP).** That's correct, as long as each has a clear job (§5).

### ⚠️ What's wrong or missing

**1. The workflow contradicts your own philosophy.**
Refraction (like the Dota ability it's named after, and the Linken's Sphere item that inspired the project) blocks automatically. Your workflow is manual and interactive: the user pastes a URL, picks E2E or specific, reviews, then runs. That's a _test authoring tool_, not a shield. The shield is:

> **On every PR or deploy to staging, the suite runs automatically, blocks the merge if it fails, and tells you whether the failure is a real bug, a flaky test or an outdated test.**

The interactive flow is just **onboarding** (building the suite once). The product is the **automatic gate** after that. Your current design stops right where the value starts.

**2. "Before deployed to production" vs. "provide your app URL".**
A URL means the app is _already deployed somewhere_. To catch bugs before production you have to plug into:

- **Preview deployments** (Vercel, Netlify, Render, Railway: a URL for each PR)
- **CI** (a GitHub Action or GitLab CI step that calls your API)
- **Private environments** (staging behind a VPN, localhost). That needs a **tunnel or self-hosted runner**, because your cloud browsers can't reach `localhost:3000`.

None of this appears in your design, and it's the core of the "pre-production" promise.

**3. "Collecting selectors" as its own step is over-engineering.**
Current Playwright best practice is role- and text-based locators (`getByRole`, `getByLabel`, `getByTestId`), generated _while the live page is open_ and checked by actually running them. A separate selector catalog or "selector collection phase" adds a stage that drifts out of date. Let the generator write locators while browsing, check them by running, and store them in page objects only if the code needs that. Don't build a selector database for v1.

**4. "E2E vs specific test" is the wrong question to ask users.**
Users think in **flows** ("signup", "checkout", "invite teammate"), not test types. Better onboarding: _"Here are the 8 critical flows we found in your app. Pick the ones that would cost you money if they broke."_ That gives you a smaller suite, higher-signal results and lower LLM cost.

**5. The report is the least differentiated part.**
Playwright already produces HTML reports, traces, videos and screenshots. Re-rendering those isn't a product. What _is_ a product:

- **Failure classification**: real regression, flaky, test outdated by an intentional UI change, or environment down
- **History and flake-rate tracking** per test
- **"Here's the diff that probably caused it"**, using PR context
- In MCP mode, **sending the failure back to the coding agent with a suggested fix**. TestSprite already does this, so match it.

---

## 4. The hard problems you haven't addressed

These decide whether customers stay after week two.

### 4.1 The test oracle problem: most important

An AI exploring a URL learns **what the app does**, not **what it should do**. If checkout currently charges the wrong tax, the generated test asserts the wrong tax. You've just made the bug permanent.

Ways to deal with it:

- **Local/code mode has an edge here.** It can read the code, tests, README, and PR descriptions or tickets to infer _intent_. Use it.
- **Portal mode:** let users attach specs (PRD, user stories, acceptance criteria, Jira or Linear tickets) and generate scenarios _from intent_, then map them to the UI.
- **Be honest in your positioning.** URL-only generated tests are **regression tests** (they catch _changes_), not correctness tests. That's still valuable. Just don't promise "no bugs reach production".

### 4.2 Authentication

Almost every app worth testing sits behind login. You need: test-account credential storage (encrypted, scoped), saved storage-state sessions, handling for OAuth/SSO redirects, **2FA/OTP** (test inboxes or SMS, TOTP seeds) and CAPTCHAs on staging (customers must turn them off for your runner, so document it). Practitioners report that a lot of "flaky" failures are really **session/auth failures**, not locators.

### 4.3 Test data and destructive actions

- Exploration agents **click things**. "Delete account", "Send invoice", "Charge card" and "Email all users" all exist. You need a **safety policy**: never run against production, a denylist of destructive patterns, an explicit opt-in per environment.
- Tests have to be **repeatable**. That means creating and cleaning up their own data, unique emails per run, and not depending on run order. Plan seed/teardown hooks or an API-based setup from day one.

### 4.4 Flakiness and healing

- Industry reports claim self-healing cuts selector maintenance by 85–95%. One practitioner's own analysis found **locators cause only ~28% of real failures**. The rest is timing, data, environment and real bugs.
- **Auto-healing that rewrites assertions hides bugs.** The rule: the healer can fix _locators_; changes to _assertions_ need a human to approve them (open a PR, don't commit silently).
- Expect **15–30% rework** on AI-generated tests, according to practitioners. Your review UI has to make that rework fast.

### 4.5 Security and compliance

You'll store customers' staging credentials and run browsers against their apps. Starting on day one: browser sessions isolated per tenant, encrypted secrets, audit logs, short-lived artifacts (videos and traces can contain PII). **SOC 2** will come up in your first serious B2B deal. Plan for it, but don't do it before you have revenue.

### 4.6 Unit economics

- Exploration plus generation is the expensive part (LLM tokens plus browser minutes). Re-exploring big apps can cost several dollars per run.
- Runs are cheap (browser minutes only). **Price around runs and the number of flows maintained**, and cap or meter exploration.
- The reference prices around you run from $19–69/mo (TestSprite, dev-tool tier) to $250–300/mo (Bug0 or Octomind, team tier) to $2.5k+/mo (managed). The middle is the most crowded.

---

## 5. Recommended positioning and scope (not over-engineered)

### 5.1 Pick a wedge

Suggested: **"An automatic QA gate for small product teams that ship with AI coding agents."**

- These teams ship fast (Cursor, Claude Code), have no QA engineer, already deploy preview environments on Vercel and the like, and feel regressions painfully.
- Promise: _"Connect GitHub plus your preview URL. Within an hour your critical flows are guarded on every PR."_

Other wedges to consider: agencies (many client apps, need proof of QA for clients), regional markets underserved by US vendors (local language, local payment, local pricing), or a vertical (e-commerce checkout flows). **Pick one.** Don't sell to everyone.

### 5.2 What each entry point is for

| Entry               | Job                                                                                                                                                         | Monetization                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **MCP (local)**     | Distribution. Free or cheap, great developer experience, explores the _code_ to infer intent, writes tests into the repo, sends failures back to the agent. | Free tier → converts when the team wants CI gating and history |
| **Web portal + CI** | The paid product: scheduled and PR-triggered runs, the merge gate, history, flake tracking, failure triage, team access.                                    | Subscription by flows and runs                                 |

**Both share one artifact: plain Playwright tests in the customer's repo** (or synced from it). That keeps your architecture simple, one source of truth instead of two.

### 5.3 MVP scope (v1)

**Build:**

1. GitHub app and Action: run on PR against the preview URL, post a status check plus a PR comment
2. Onboarding: URL plus test login → AI explores → suggests 5–10 critical flows → user reviews and edits them in natural language → generates Playwright tests → **commits them as a PR to the customer's repo**
3. Deterministic runner: Playwright in isolated containers, traces, videos
4. Run history plus a simple failure classification (real failure / flaky after retry / environment down)
5. MCP server: same pipeline, run locally, code-aware
6. Locator-only healing that opens a PR

**Don't build for v1:** a selector database, a custom report renderer (embed Playwright's), mobile, visual regression, load testing, no-code test editors, multi-browser grids, a self-hosted enterprise edition, SSO/SAML, or your own model fine-tuning.

### 5.4 Suggested architecture (lean)

```
[GitHub App / Action] ─┐
[Web Portal] ──────────┼─> [API + Postgres + Job Queue]
[MCP Server (local)] ──┘          │
                                  ├─> AI workers (exploration/generation; LLM + Playwright MCP)  ← rare, metered
                                  └─> Runner workers (plain `npx playwright test` in containers) ← frequent, cheap
                                             └─> Object storage (traces, videos, reports)
```

- AI workers and runner workers are **separate queues and separate scaling**. That's your AI/deterministic split, made real in the infrastructure.
- Reuse Playwright's agent definitions and MCP where you can. Don't rebuild the planner and generator from scratch. Your value is the layer on top: orchestration, safety, CI, history and triage.

---

## 6. Validate before you build too much

1. **Talk to 15–20 target users** (teams without QA that ship with AI agents). Ask: _"How did you catch your last production regression? What did it cost?"_ If they don't feel the pain, stop.
2. **Do it by hand ("concierge MVP")** for 3–5 teams. Use Playwright Test Agents plus Claude Code yourself to build and maintain their suites for 4 weeks. Measure: how many real bugs got caught? How many hours did maintenance take? Would they pay $X/mo?
3. **Compete directly:** try TestSprite, Momentic and Playwright Test Agents on the same app. Write down exactly where each one fails. **Your product is the list of those failures.**
4. **Success criteria for going all in:** at least 3 teams willing to pay, and at least 1 real regression caught per team per month.

---

## 7. Final verdict

| Dimension                    | Score          | Note                                                                                                      |
| ---------------------------- | -------------- | --------------------------------------------------------------------------------------------------------- |
| Technical feasibility        | 🟢 High        | The building blocks are mature. The hard parts are auth, data and environments, not AI.                   |
| Problem validity             | 🟢 High        | Test maintenance and regressions are real, widely felt pain, made worse by AI-written code.               |
| Differentiation (as written) | 🔴 Low         | It overlaps almost completely with free Playwright agents plus TestSprite plus Momentic.                  |
| Differentiation (re-scoped)  | 🟡 Medium      | An automatic PR gate, intent-aware scenarios, honest triage and a focused niche.                          |
| Business risk                | 🟡 Medium–High | Crowded, well-funded competitors, and an incumbent (Microsoft/Playwright) moving into the space for free. |
| Name                         | 🟢 Decided     | **Refraction**. Clean in a quick search; formal trademark check still to do.                              |

**Bottom line:** the idea can be built and the pain is real, but "AI generates Playwright tests from a URL" is already a commodity. Win on what happens **after** generation: **runs automatically on every change, blocks bad merges, keeps tests trustworthy, and says clearly whether a failure is a bug.** That's the actual Refraction. Build that, for one well-chosen customer type, and nothing more for v1.

---

## Sources

- [Playwright Test Agents: official docs](https://playwright.dev/docs/test-agents)
- [State of the Playwright AI ecosystem in 2026 (Currents)](https://currents.dev/posts/state-of-playwright-ai-ecosystem-in-2026)
- [I tested Playwright's new AI agents against AI-native platforms](https://dev.to/valentijngit/i-tested-playwrights-new-ai-agents-against-ai-native-testing-platforms-heres-what-i-found-3lm6)
- [Playwright just shipped the fix for flaky tests I built 3 years ago](https://dev.to/aiwithanton/playwright-just-shipped-the-fix-for-flaky-tests-i-built-3-years-ago-56nf)
- [TestSprite pricing](https://testsprite.com/pricing) · [Bug0 on TestSprite pricing](https://bug0.com/knowledge-base/testsprite-pricing) · [TestSprite 2.0 MCP server news](https://www.webull.com/news/13164622798693376)
- [Momentic raises $15M (TechCrunch)](https://techcrunch.com/2025/11/24/momentic-raises-15m-to-automate-software-testing) · [Momentic debuts Mo (SiliconANGLE)](https://siliconangle.com/2026/09/28/momentic-debuts-mo-ai-agent-to-automate-software-testing-without-scripts/)
- [Autosana raises $3.2M (SiliconANGLE)](https://siliconangle.com/2026/02/17/autosana-lands-3-2m-automate-mobile-web-ui-testing-agentic-ai/)
- [AI software testing startups: 2026 guide](https://codenote.net/en/posts/ai-software-testing-startups-2026/)
- [Bug0 on Octomind pricing](https://bug0.com/knowledge-base/octomind-pricing) · [Toolradar: Octomind](https://toolradar.com/tools/octomind) · [RFP.wiki: LambdaTest vs Octomind (shutdown mention)](https://www.rfp.wiki/artificial-intelligence/ai-augmented-software-testing-tools/lambdatest/octomind)
- (Name research) [Recorded Future: Profiling the Linken Sphere anti-detection browser](https://www.recordedfuture.com/research/linken-sphere-profile) · [AlternativeTo: Linken Sphere](https://alternativeto.net/software/linken-sphere/about)

_Note: competitor prices and funding come partly from third-party or vendor-authored pages and some conflict with each other. Check them on the primary sites before you use them in a pitch deck._

---

## Discussion outcomes

_Agreed with the user on 2026-11-22. Each decision is recorded as an ADR in `docs/DECISIONS.md`._

1. **Name:** the project is called **Refraction** (Templar Assassin's ability that blocks incoming
   hits). "Linken Sphere" was dropped because of the anti-detect browser conflict. → ADR-0002
2. **MCP first:** the main entry point is an MCP server for people who build apps with coding
   agents and have no QA. → ADR-0003
3. **The AI runs in the user's coding agent (option A):** Refraction makes no LLM calls in v1. → ADR-0004
4. **AI never writes test code:** the agent decides what to do while recording, and Refraction
   generates the Playwright spec deterministically from the recorded actions. → ADR-0005
5. **Local execution only:** tests run against the dev server before any deploy. No CI and no
   deployed URLs in v1. The automatic trigger is an agent rule that makes the coding agent re-run
   flows before it says "done". → ADR-0006
6. **The user provides ready test users (personas).** No signup, OAuth or 2FA automation. → ADR-0007
7. **Flow-based testing:** no "E2E vs specific" choice. The unit is a user flow. → ADR-0008
8. **Guardrails enforced in code**, in layers (host allowlist, network block, action filter,
   limits). → ADR-0009
9. **Portal:** history, evidence and sharing. Sync is opt-in, and evidence upload is a separate
   opt-in. Monetize retention, projects and sharing; no credits in v1. → ADR-0010
10. **Tech stack:** all TypeScript in a pnpm monorepo. → ADR-0011. The portal is a Hono API
    plus a Vite + React SPA (Next.js rejected). → ADR-0012
11. **Workflow:** the document-driven workflow is adopted from the odysseus project. → ADR-0001

The full v1 specification is now split across `docs/PROJECT_PLAN.md` (scope) and
`docs/ARCHITECTURE.md` (design).
