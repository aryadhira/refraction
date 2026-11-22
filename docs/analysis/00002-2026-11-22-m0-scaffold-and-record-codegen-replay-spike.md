# Analysis 00002: M0 scaffold and record → codegen → replay spike

- **Date:** 2026-11-22
- **Status:** Reviewed
- **Type:** tech-decision
- **Related:** ADR-0004, ADR-0005, ADR-0009, ADR-0011, ADR-0014 … ADR-0018, plan 00001; PROJECT_PLAN §6 (M0); ARCHITECTURE §2.2–2.5, §7

## 1. Context

M0 has to prove Refraction's riskiest assumption before we build anything else. The assumption is
that **a coding agent can drive Refraction's guarded browser step by step, and Refraction can turn
those steps into a deterministic Playwright spec that replays green 10 out of 10 times** (ADR-0005).
M0 also creates the monorepo and fixes the toolchain choices that ADR-0011 left open (lint, format,
test, build, Node version).

## 2. Current state

- The repo holds docs only: core docs, ADR-0001 … ADR-0013, the logo set. There's no code and no
  `package.json`.
- ARCHITECTURE §7 says "Node 20+" and leaves "unit tests, lint, format" as TBD for this analysis.
- ARCHITECTURE §2.4 specifies a hand-written locator priority list (testid → role → label →
  placeholder → text → CSS).
- M0's exit criterion (PROJECT_PLAN §6): one flow recorded by Claude Code and replayed green 10/10.

## 3. Findings

### 3.1 Playwright now exposes the exact primitives the recorder needs (public API)

- **Latest version:** 1.65.0 (released 2026-11-05).
  [Release notes](https://playwright.dev/docs/release-notes) ·
  [1.65 summary](https://testdino.com/blog/playwright-1-65-release)
- **AI snapshots with refs** (since v1.59): `page.ariaSnapshot({ mode: 'ai' })` and
  `locator.ariaSnapshot({ mode: 'ai' })` return an accessibility tree annotated with refs like
  `[ref=e2]`. AI mode includes iframes and doesn't wait for elements.
  [Locator API](https://playwright.dev/docs/api/class-locator) ·
  [Page API](https://playwright.dev/docs/api/class-page)
- **Locating by ref:** `page.getByRef('e2')` (also the `aria-ref=e2` selector). **A ref is only valid
  for the latest snapshot of its frame.**
- **Ref → resilient locator:** `locator.normalize()` turns a ref locator into a locator that follows
  best practices, and `toString()` gives the code, "the same way codegen does" (for example
  `getByRole('button', { name: 'Submit' })`). Added in v1.59 and documented for every language.
  [Locator API](https://playwright.dev/docs/api/class-locator) ·
  [Java 1.65 notes](https://playwright.dev/java/docs/release-notes)
- **The private API is gone:** the private `page._snapshotForAI()`, which earlier tools relied on, no
  longer exists in 1.61+. Tools that used it lost their refs.
  [agent-eye issue #12](https://github.com/Disesfgewu/agent-eye/issues/12)
- **Also relevant:** `locator.within()` (1.64) for scoping, and cross-frame locators (1.63).
  [1.64 summary](https://testdino.com/blog/playwright-1-64-release)

**What this means:** we don't need to write our own locator generator. The recorder can do
snapshot (with refs) → the agent picks a ref → act on `getByRef(ref)` → `normalize().toString()` →
store that string in the recording. That's Playwright's own codegen-quality locator logic,
maintained by Microsoft. The custom priority list in ARCHITECTURE §2.4 becomes a **quality check**
on the normalized result (for example, flag it as fragile if it's CSS or `nth=`), not a generator.

### 3.2 The MCP TypeScript SDK v2 is the stable line

- v2 (latest v2.4.0, 2026-10-23) implements the 2026-07-28 spec. It uses new package names
  (`@modelcontextprotocol/server`), is **ESM-only**, and uses **Zod v4** (`zod/v4`). v1
  (`@modelcontextprotocol/sdk` 1.32.x) still gets patches, but its README points to v2.
  [v2 docs](https://ts.sdk.modelcontextprotocol.io/v2/) ·
  [releases](https://releases.sh/modelcontextprotocol/mcp-typescript-sdk.md)
- Pattern: `server.registerTool(name, { inputSchema: z.object(...) }, handler)`, where the SDK
  validates inputs and advertises the JSON Schema. `serveStdio` from
  `@modelcontextprotocol/server/stdio` handles the transport. **Logs must go to stderr** (stdout is
  the protocol).
  [Tools guide](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools) ·
  [First server](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server)
- `npx @modelcontextprotocol/inspector` can drive a stdio server without a host, which is useful for
  manual M0 checks.

### 3.3 Node.js support window

- Node 20 reached end of life on 2026-04-30, so ARCHITECTURE's "Node 20+" is outdated.
- Node 22: maintenance LTS until 2027-04-30. Node 24: maintenance LTS until 2028-04-30.
  Node 26: active LTS since 2026-10-28, until 2029-04-30.
  [endoflife.date](https://endoflife.date/nodejs) ·
  [Release WG](https://cdn.jsdelivr.net/gh/nodejs/release@main/README.md)
- Refraction runs on **users'** machines through `npx`, so the minimum supported version matters
  more than the newest one.

### 3.4 Lint and format

- Biome v2 has a single formatter + linter, type-aware rules without the TypeScript compiler, nested
  per-package configs for monorepos, and is much faster than ESLint + Prettier. ESLint still wins on
  its plugin ecosystem. Most sources recommend Biome as the default for new TypeScript repos.
  [Better Stack](https://betterstack.com/community/guides/scaling-nodejs/biome-eslint/) ·
  [comparison](https://dingjiu1989-hue.github.io/en/compare/eslint-vs-prettier-vs-biome)
- We have no ESLint plugin dependencies, so nothing ties us to ESLint.

### 3.5 Facts from our own decisions that shape M0

- No LLM inside Refraction (ADR-0004): every M0 test can be deterministic, because a script can
  simulate the agent's tool calls.
- Guardrails live in code (ADR-0009): the network block and host allowlist map directly onto
  Playwright's `context.route()` and navigation handling.
- Credentials stay local (ADR-0007): **generated specs must never contain a password**. The recorder
  has to know when a typed value is a secret.

## 4. Options

### Decision 1: Node version

#### Option A: minimum Node 22, develop on 24 (recommended)

- **Pros:** covers almost every developer's machine at launch (around 2027-03). CI tests 22, 24 and 26.
- **Cons:** Node 22 reaches end of life one month after launch, so we raise the minimum to 24 then.
- **Effort/risk:** S
#### Option B: minimum Node 24

- **Pros:** simpler; newest built-ins.
- **Cons:** excludes users still on 22 during the beta.
- **Effort/risk:** S

### Decision 2: Lint, format, test and build tooling

#### Option A: Biome v2 + Vitest + `tsc` for typechecking + tsdown to bundle only the published MCP package (recommended)

- Internal packages (`core`, `browser`, `codegen`, `runner`) export TypeScript source through
  workspace `exports`, so they have no build step. Only `packages/mcp` is bundled into a single ESM
  `dist/` for npm.
- **Pros:** one fast tool for lint and format, little configuration, and only one build output.
- **Cons:** Biome has fewer lint rules than typescript-eslint. tsdown is newer than tsup; if it
  causes trouble we switch to tsup with the same config shape.
- **Effort/risk:** S
#### Option B: ESLint + Prettier + Vitest + tsc project references

- **Pros:** the most mature rule set.
- **Cons:** slower, more configuration, and every package needs a build step.
- **Effort/risk:** M
- Task running: **pnpm scripts only** (`pnpm -r`) in both options. Add Turborepo only if build times
  hurt later.

### Decision 3: Locator generation

#### Option A: Playwright's `getByRef` + `locator.normalize().toString()`, plus our quality check (recommended)

- **Pros:** codegen-quality locators maintained by Microsoft, only public API, almost no code.
- **Cons:** our quality depends on Playwright's normalizer. We need to verify it prefers test ids and
  roles on our demo app, and the custom `testIdAttribute` has to be configured the same way at
  record time and run time.
- **Effort/risk:** S
#### Option B: our own locator generator (ARCHITECTURE §2.4 as written)

- **Pros:** full control.
- **Cons:** we'd reimplement Playwright codegen, with many edge cases (shadow DOM, frames,
  uniqueness).
- **Effort/risk:** L

### Decision 4: How personas log in

#### Option A: a recorded login flow per persona (recommended)

- Each persona gets a special flow `_login.<persona>`, recorded once by the agent with the same
  recorder. Fill steps reference secrets as `{{persona.password}}` / `{{persona.username}}`, and the
  generated code reads them as `process.env.REFRACTION_<PERSONA>_PASSWORD`. The spec becomes a
  Playwright **setup project** that writes `.refraction/.auth/<persona>.json`, which flows reuse.
- **Pros:** works with any login form (multi-step, custom components) and reuses the recorder.
  Secrets never appear in code.
- **Cons:** one extra recording per persona during setup.
- **Effort/risk:** M
#### Option B: heuristic auto-login (find email and password fields, submit)

- **Pros:** zero user steps when it works.
- **Cons:** breaks on multi-step and custom logins; that's guesswork, not determinism.
- **Effort/risk:** M (and ongoing maintenance)
- _We can add B later as a "try automatic login" step before falling back to A._

### Decision 5: How "guarded" the M0 browser is

#### Option A: layers 1 and 2 fully, layer 3 basic (recommended)

- Host allowlist and network blocklist via `context.route()` (cheap, high value). A basic action
  filter: before a click, read the target's role and name from the AI snapshot and block it if it
  matches the risky keyword list. Per-step approvals and config overrides wait for M1.
- **Pros:** the demo app's "Delete" and "Send" paths prove the safety model early.
- **Cons:** a little more M0 scope.
- **Effort/risk:** S–M
#### Option B: no guardrails in M0

- **Pros:** the spike is smaller.
- **Cons:** the core safety promise stays unproven until M1.
- **Effort/risk:** S

### Decision 6: The demo app (`examples/demo-app`)

#### Option A: Vite + React SPA + a small Hono API with in-memory data and a reset endpoint (recommended)

- Contents:
  - login for two personas (`admin`, `member`)
  - an invoices list, a "create invoice" form, and a role-based view (only `admin` sees "Delete")
  - a **Delete** button, which is risky
  - **Send invoice**, which calls a fake external email API, so the network block can be tested
  - `POST /__reset` to reset the seeded data
- **Pros:** matches our target users' stack (an SPA with client routing and async rendering, which
  is where locators and waits get tested). Fully deterministic, no database.
- **Cons:** we have to build a small app (about a day).
- **Effort/risk:** S
#### Option B: a server-rendered Hono app with no build step

- **Pros:** the simplest option.
- **Cons:** doesn't exercise SPA behaviour, so the result proves less.
- **Effort/risk:** S

### Decision 7: Browser visibility while recording

#### Option A: headed while recording, headless while running, both configurable (recommended)

- **Pros:** users and we can _watch_ the agent work, which builds trust and makes debugging easy.
  Runs stay fast and are suitable for CI later.
- **Cons:** a headed window can grab focus on some operating systems.
- **Effort/risk:** S
#### Option B: always headless

- **Pros:** quiet.
- **Cons:** opaque; harder to trust and to debug.
- **Effort/risk:** S

### Proposed M0 scope (with the recommended options)

- **Repo scaffold:** pnpm workspace; packages `core`, `browser`, `codegen`, `runner` and `mcp`;
  `examples/demo-app`; Biome, Vitest, `tsc`, tsdown; `.nvmrc` (24); `engines` set to `>=22`.
- **`core`:** Zod schemas for a minimal `config.yaml` (base_url, personas, guardrails) and the flow
  YAML; the recording format; risky-keyword rules; host and network rules.
- **`browser`:** guarded session (allowlist, network block, basic action filter); `snapshot()` in AI
  mode; `act()` and `expect()` on refs; a recorder that stores `normalize().toString()` plus the step
  id and how secrets are referenced.
- **`codegen`:** recording → spec text (step markers, `process.env` for secrets, web-first
  assertions); login recordings → setup project.
- **`runner` (minimal):** write a generated `playwright.config.ts`, run `playwright test` as a
  child process, parse the JSON reporter output into pass/fail. Full classification waits for M1.
- **`mcp` (M0 tools only):** `refraction_snapshot`, `refraction_record_start`, `refraction_act`,
  `refraction_expect`, `refraction_record_finish`, `refraction_run`. Built on MCP SDK v2 over stdio.
  Flows can be passed inline in M0; YAML files come with flow CRUD in M1.
- **Proof:**
  1. A **deterministic end-to-end test** (Vitest) that calls the tools the way an agent would. It
     records the login flow and a "create invoice" flow on the demo app, generates the specs, and
     runs them **10 times**, all green.
  2. A **guardrail test**: clicking "Delete" is blocked, and the "Send invoice" email call is blocked
     and logged.
  3. A **manual demo in Claude Code** (`claude mcp add refraction -- node packages/mcp/dist/index.js`):
     the agent records the same flow from a plain-language description, and the spec replays 10/10.

## 5. Recommendation

Take **option A for all seven decisions**, with the M0 scope above. The biggest change from the
current docs: **use Playwright's public ref + `normalize()` API instead of building our own locator
generator.** This removes the largest technical risk in ADR-0005 and saves weeks.

Decisions that should become ADRs after review:

- ADR: Node support policy (minimum 22, develop on 24, CI on 22, 24 and 26; raise the minimum when
  a version reaches end of life)
- ADR: Toolchain (Biome, Vitest, tsc, tsdown; pnpm scripts; internal packages unbundled)
- ADR: Locators come from Playwright `normalize()` on AI-snapshot refs (refines ADR-0005)
- ADR: Personas log in through recorded login setup flows, with secrets as env placeholders (refines ADR-0007)
- ADR: MCP SDK v2 (`@modelcontextprotocol/server`, ESM-only, Zod v4)

## 6. Impact

- **mcp + packages:** created in M0, as scoped above.
- **api / web:** none.
- **infra:** root `package.json`, `pnpm-workspace.yaml`, `biome.json`, `tsconfig.base.json`,
  `.nvmrc`, `vitest` configuration. Playwright's Chromium download (about 150 MB) is needed on dev
  machines and in CI.
- **docs:**
  - ARCHITECTURE §2.4 (locator strategy becomes normalize + quality check)
  - §2.5 (login setup project)
  - §3.1 (secret placeholders in flows)
  - §7 (Node version, toolchain, MCP SDK v2)
  - PROJECT_PLAN §6 (M0 scope detail)
- **Security:** secrets are never written into specs or recordings; network block from day one.
- **Performance:** AI snapshots of large pages can be big, which costs the agent tokens. M0 measures
  this on the demo app; scoping snapshots with `locator.ariaSnapshot()` is the mitigation.

## 7. Open questions

1. **Node minimum:** 22 (wider reach, raise it in 2027) or 24 (simpler)?
2. **Login flows:** OK to require one recorded login per persona (option A), with heuristic auto-login
   only as a later convenience?
3. **Guardrails in M0:** include layers 1–2 and a basic layer 3 (option A), or keep M0 to the
   recording loop only?
4. **Demo app stack:** Vite + React + Hono (option A)?
5. **Headed recording:** OK to show the browser window while the agent records?
6. **Where M0 runs:** I'll build and test on your Windows machine. Should M0 also add a GitHub Actions
   CI workflow for _our own_ repo (lint, typecheck, tests)? That's separate from the "no CI for users"
   decision in ADR-0006.

## 8. Discussion outcomes

_Reviewed with the user on 2026-11-22._

1. **Node:** minimum **22**, develop on 24 (Decision 1, option A). → ADR-0014
2. **Tooling:** Biome + Vitest + tsc + tsdown, with pnpm scripts (Decision 2, option A). → ADR-0015
3. **MCP SDK:** v2, `@modelcontextprotocol/server` (§3.2). → ADR-0016
4. **Locators:** Playwright AI-snapshot refs + `normalize()`, plus our quality check (Decision 3,
   option A). → ADR-0017
5. **Login:** one recorded login flow per persona, with secrets as env placeholders (Decision 4,
   option A). → ADR-0018
6. **Guardrails: moved out of M0 to M1** (Decision 5, **option B**). The M0 browser has no
   guardrails. The demo app still includes the "Delete" and "Send invoice" paths so M1 can test
   guardrails against them.
7. **Demo app:** Vite + React SPA + Hono API (Decision 6, option A).
8. **Recording browser:** headed while recording, headless while running (Decision 7, option A).
9. **CI for this repo:** not now. M0 is verified locally on the user's Windows machine.

Changes to the M0 scope in §4: remove guardrails from `browser` and drop proof step 2 (the
guardrail test). Everything else stands.
