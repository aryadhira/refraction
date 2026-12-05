# Plan 00007: M1 slice 4b: `explore` and the `propose-flows` prompt

- **Date:** 2026-12-05
- **Status:** Done
- **Approved:** 2026-12-05
- **Based on:** analysis 00007 (Reviewed; outcome 10, E1 from analysis 00003). Refines ADR-0009, ADR-0020, ADR-0028. Slice 4b of M1.
- **Changelog:** 00009

## 1. Goal

The agent can see the app before it proposes flows. `refraction_explore` crawls the running app as a
persona, safely, and returns a small site map (routes, forms and their fields, buttons, which controls
look risky) that a model can use, with the full data in a file. The `propose-flows` prompt turns that
map plus the code into draft flows for the user to approve. Proven on the destructive app (nothing but
GET requests reach the ledger; logout, destructive links and other hosts are never followed) and on the
demo app (a logged-in crawl that finds the forms and flags Send and Delete).

## 2. Scope

- **In:** pure crawl helpers in `core` (which links to follow, route templates, layout detection, the
  compact map and its size budget); the crawler on the guarded session in `browser`;
  `refraction_explore` and the `propose-flows` prompt in `mcp`; two pages in the destructive app; docs
  (one ADR, ARCHITECTURE §2.2, §2.3, §3.1, README, PROJECT_PLAN).
- **Out:** opening menus, tabs or modals by clicking (E2, later if E1 is too shallow); following links
  that only exist after a click; JavaScript-only navigation without `a[href]`; any form submission,
  ever; sample apps and timing (slice 5).

## 3. Design

1. **Never act.** The crawler only navigates (`goto`) to links it found and reads the page. It never
   clicks, types or submits. It runs in the guarded session, so the network rules, dismissed dialogs,
   blocked downloads and blocked service workers apply as in recording.
2. **Which links are followed** (pure `linkDecision`): same origin as `base_url` only; `http(s)` only
   (`mailto:`, `tel:`, `javascript:` skipped); the hash dropped; skipped and reported:
   - **logout** links (path like `/logout`, `/log-out`, `/signout`, `/sign-out`, `/logoff`, or link
     text like "Log out", "Sign out", "Keluar"): following one ends the session for the rest of the
     crawl;
   - **destructive GET paths** (`isRiskyPath`, the same rule as the guard);
   - **downloads** (a `download` attribute, or a file extension such as `.pdf`, `.zip`, `.csv`, `.xlsx`);
   - **other hosts**.
3. **Route templates** (pure): path segments that are numbers, UUIDs or long hex become `:id`, so
   `/invoices/12` and `/invoices/13` are one route `/invoices/:id`. A route is visited at most **twice**;
   the rest are counted (`more_like_this`). Query strings count by their key names, not values, so
   `?page=2` … `?page=40` is one route.
4. **Limits:** `explore.max_pages` (30), `max_depth` (4), `max_seconds` (300) from the config;
   `max_pages` can be lowered (not raised) from the tool input. The result says why the crawl stopped.
5. **What is read per page** (one in-page function, plus `describeInPage` for each control):
   title, path, HTTP status, headings (h1 to h3), links (text, target), buttons and submit inputs with
   their accessible name, forms (action, method, fields with their **own** label text, type, name,
   required, and the submit label), and tables (column names, row count). Each button and submit is
   judged with `assessAction` in explore mode, so risky controls are listed with the reason. Lists are
   capped per page (links 200, buttons 100, fields 50).
6. **Layout:** a link or button found on at least 60 % of the visited pages (and on two or more) is
   listed once under `layout` and removed from the pages.
7. **Output.**
   - The tool returns a **compact site map**: routes (template, a sample path, title, main heading,
     forms as field labels plus the submit label, non-risky buttons, risky controls with the reason,
     `more_like_this`), the layout, what was skipped and why, the stop reason, and the path of the full
     data. It is cut to about **24 KB** (≈ 6,000 tokens), routes beyond that summarized by count with
     a pointer to the file.
   - The **full data** goes to `.refraction/explore/<timestamp>.json` and `latest.json` (gitignored by
     `init`); the newest 5 crawls are kept.
   - **Credentials are redacted** from both, like every snapshot (ADR-0028): a page often shows the
     signed-in user's email.
8. **Persona:** with `persona`, the crawl uses its saved login state (the login flow must have been
   recorded, as for recording a flow); without it, the crawl is anonymous.
9. **`propose-flows` prompt** (arguments optional: `focus?`): call `refraction_explore` (or read the
   latest map) and read the code for routes, forms, validation and what success looks like; propose
   five to ten flows, critical first; for each the persona, plain-language steps, and expectations
   taken from the code and what the user wants, not only from what the app shows today (so a current
   bug is not written down as expected); name risky steps as such (they need the user's approval);
   save each with `refraction_flow_save` as a draft, show them to the user, never approve them.

## 4. Steps

- [x] 1. **Core: crawl helpers (pure).** Files: `packages/core/src/explore.ts`, tests.
  - `linkDecision()`, `routeTemplate()`, `routeKey()` (template plus query key names), `findLayout()`,
    `compactSiteMap()` with the size budget, and the explore output types.
  - Tests: every skip reason (logout by path and by text, English and Indonesian; risky paths; downloads
    by attribute and extension; other origins; `mailto:`/`tel:`/`javascript:`; hash-only), templates
    (numbers, UUIDs, hex, slugs left alone), query keys, layout thresholds, the budget cutting routes
    and saying so.
- [x] 2. **Destructive app: a catalog.** Files: `examples/destructive-app/src/pages.ts`, `server.ts`,
      tests.
  - `/catalog` with links to `/items/1` … `/items/40` and `?page=2` … `?page=5`; `/items/:id` pages;
    the index links to it.
- [x] 3. **Browser: the crawler.** Files: `packages/browser/src/explore.ts`, `session.ts` (`settle()`
      becomes public), tests.
  - `explore({ guardrails, baseURL, persona?, storageState?, env?, startPath, limits, launchArgs? })`:
    breadth first, the link rules, two samples per route, the limits, per-page reading, risk flags,
    layout, redaction of the whole result.
  - Tests against the destructive app (with fake hosts mapped to the ledger): every request in the
    ledger is a GET; `/logout`, `/delete/5` and other hosts are never requested and are reported as
    skipped; risky buttons ("Delete account", "Pay now", "Hapus data", the form posting to
    `/admin/delete-all`) are listed as risky with a reason; dialogs on load are dismissed; the catalog
    visits two items and counts the rest; `max_pages` and `max_seconds` stop the crawl and say so; a
    credential value that appears on a page is redacted.
  - Against the demo app as admin (storage state from a scripted login): the invoice form's fields are
    "Customer", "Item", "Amount" (not the select's options); "Send invoice" and "Delete invoice" are
    risky; "Invoices" is layout. The compact map's size is measured and recorded.
- [x] 4. **MCP: `refraction_explore` and `propose-flows`.** Files: `packages/mcp/src/explore.ts`,
      `prompts.ts`, `server.ts`, tests.
  - The tool: config and guardrails, the persona's login state (a clear error if the login flow is not
    recorded), `max_pages` lowered only, files under `.refraction/explore/` (newest five kept), the
    compact map as the result.
  - The prompt; server instructions mention exploring before proposing flows.
  - Tests: the tool on temp projects (missing login state, a lowered and a refused-to-raise
    `max_pages`, files written and pruned); the prompt's content (steps, expectations from code,
    drafts only, safety rules).
- [x] 5. **End-to-end proof.** File: `packages/mcp/test/explore-e2e.test.ts`.
  - Through the built server: explore the destructive app (ledger: GETs only, the skips reported, risky
    controls listed, the full file on disk); explore the demo app as admin after recording the login
    (forms, risky buttons, layout; no credential in the output); the tool result stays under the budget.
- [x] 6. **Docs.** `adr` and `update-core-docs` skills.
  - ADR-0029: the explore contract (GET-only crawl of found links, never act; the skip rules; route
    templates; the compact map and the full file; redaction).
  - ARCHITECTURE §2.2 (`refraction_explore` row and output, `propose-flows`), §2.3 (explore mode as
    built), §3.1 (`.refraction/explore/`); README; PROJECT_PLAN (slice 4 done).
- [x] 7. **Close-out.** Biome (check its exit code), typecheck, full tests; changelog; plan `Done`.

## 5. Verification

- **Commands (repo root, Node 24):** `pnpm exec biome check .` (exit code, not only the summary line),
  `pnpm typecheck`, `pnpm test`, `node scripts/build.mjs --check` in `packages/support`.
- **Unit:** the link rules, templates, layout and budget.
- **Integration and end to end:** the ledger shows only GETs during a crawl; skips reported; risky
  controls flagged; redaction; limits; the demo app's forms.
- **Regression:** the existing 436 tests.
- **Manual (please, when you can):** run "explore the app and propose flows" in Claude Code on a small
  app of yours and tell me whether the proposals are sensible.

## 6. Risks & rollback

- **A GET with side effects that does not look destructive** (for example `/jobs/run`). The crawler
  follows only `a[href]` links, skips destructive-looking paths and never submits forms, but a link
  that changes data with an innocent path would be followed. Stated in the ADR; the crawl runs against
  the dev app only (layer 1).
- **Shallow results on button-driven apps** (E1 sees only `a[href]`). Reported as a known limit; E2
  later if needed.
- **Output size** on large apps: the budget and the file.
- **A page that never settles** (polling, animations): `settle()` already caps at a few seconds; the
  crawl has `max_seconds`.
- **Rollback:** additive; reverting this slice's commits removes the tool and the prompt.

## 7. Deviations

_Filled during implementation._

1. **Step 3, a control's name:** the accessible name prefers `aria-label` over the visible text (an
   icon button shows only "✕" but is named "Remove"); a test found the first version naming it "✕".
2. **Step 3, links to the current page** are kept in the page's link list (they are often the
   navigation) but not visited again; without them the navigation was not recognised as layout.
3. **Step 3, measured sizes:** the compact map is about 2,765 characters (≈ 690 tokens) for 15 pages
   of the destructive app and 940 characters (≈ 235 tokens) for the demo app.
4. **Step 4:** the crawl always runs headless, and the result's `guardrail` list carries anything the
   guarded session stopped or dismissed during the crawl.
