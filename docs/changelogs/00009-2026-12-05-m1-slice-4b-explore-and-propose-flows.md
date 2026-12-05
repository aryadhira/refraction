# Changelog 00009: M1 slice 4b: `explore` and the `propose-flows` prompt

- **Date:** 2026-12-05
- **Plan:** 00007
- **Analysis:** 00007
- **Type:** feature

## Summary

The agent can now see the running app before it proposes flows. `refraction_explore` crawls it by
following its links only, never clicking, typing or submitting, never following a logout, a
destructive link or another host, and lists risky controls without touching them. It returns a small
site map and keeps the full data in a file. The `propose-flows` prompt turns the map plus the code into
draft flows for the user to approve. This completes slice 4 and every M1 feature; slice 5 is validation.

## Changes

### MCP & packages (`packages/*`)

1. `packages/core/src/explore.ts` (pure): `linkDecision()` (logout by path or text, English and
   Indonesian; destructive paths; downloads by attribute or extension; other origins; non-HTTP; the
   page itself), `routeTemplate()` and `routeKey()` (numbers, UUIDs, long hex become `:id`; query keys,
   not values), `findLayout()` (on at least 60 % of pages and two or more), `compactSiteMap()` with a
   24,000-character budget and a count of routes left in the file, and the explore result types.
2. `packages/browser/src/explore.ts`: the crawler on the guarded session. Breadth first from a start
   path, two samples per route, `max_pages`, `max_depth` and `max_seconds`; per page the title,
   headings, links, visible controls (each judged with `assessAction` in explore mode, named by its
   accessible name), forms with their fields' own label text and submit label, and tables; risky
   controls and forms posting to destructive paths are marked; layout is listed once; the result is
   redacted string by string. `Session.settle()` is now public.
3. `packages/mcp`: `refraction_explore({ persona?, start_path?, max_pages? })` (a persona needs its
   recorded login; the page limit can only be lowered; the full result goes to
   `.refraction/explore/<id>.json` and `latest.json`, newest five kept) and the `propose-flows`
   prompt; the instructions mention exploring before proposing. 18 tools, 3 prompts.
4. `examples/destructive-app`: `/catalog` with 40 item links and four paginated links, and `/items/:id`.

### Docs / Infra

1. `docs/DECISIONS.md`: ADR-0029 (the explore contract).
2. `docs/ARCHITECTURE.md`: §2.2 `refraction_explore` and `propose-flows`, §2.3 explore mode as built,
   §3.1 `.refraction/explore/`, status line (M1 slices 1 to 4 implemented).
3. `docs/PROJECT_PLAN.md`: §5.1 step 4, M1 status. `README.md`: proposing flows, tools table, status.

## Verification

Run on macOS, Node 24.22.3, pnpm 12.21.0, on 2026-12-05, checking each command's exit code:

1. Build: `pnpm test` builds the MCP bundle first; `node scripts/build.mjs --check` in
   `packages/support` — exit 0 (up to date)
2. Lint/typecheck: `pnpm exec biome check .` — exit 0 (133 files); `pnpm typecheck` — exit 0, all 8
   packages
3. Tests: `pnpm test` — exit 0, **485 passed, 0 failed** in 33 files (436 before this slice). New:
   - `core/test/explore.test.ts`: every link rule (including "Payments", "Logs" and "Log in" being
     followed), templates, query keys, layout thresholds, the map's content and its budget.
   - `browser/test/explore.test.ts`: on the destructive app, the ledger holds **only GET requests** to
     the app and nothing to another host; `/logout`, `/delete/5` and the external link are never
     requested and are reported as skipped; "Delete account", "Hapus data", "Pay now", "Close account",
     "Send newsletter", the icon button "Remove" and a "Save" button posting to `/admin/delete-all` are
     listed as risky, with no `/api/` request in the ledger; the catalog visits two items and counts 38
     more, and two of the five paginated pages; navigation is layout; `max_pages` and `max_seconds` stop
     the crawl; credential values on a page are redacted. On the demo app as admin: the invoice form's
     fields are "Customer", "Item", "Amount", "Send invoice" and "Delete invoice" are risky, the crawl
     stays signed in, and no credential appears.
   - `mcp/test/explore-tool.test.ts`: files written, the limit lowered but not raised, a persona
     without a recorded login refused before any browser starts, pruning.
   - `mcp/test/prompts.test.ts`: `propose-flows` content and step order; the instructions.
   - `mcp/test/explore-e2e.test.ts`, through the built server: the destructive app mapped with GET
     requests only and the map under its budget; on the demo app, `explore` refused before the login is
     recorded, then, after recording it, a signed-in map with the form and the risky buttons and no
     credential in any output or in `latest.json`.

## Breaking changes / migration

None. `init` already adds `.refraction/explore/` to `.gitignore`; projects set up by hand should add it.

## Follow-ups

- **Slice 5 (validation):** three sample apps (Next.js, Vite + React, and a third one still to choose),
  the timed install-to-first-green-flow under 15 minutes, and the destructive app as a gate.
- **Please try it on a real app:** "Set up Refraction for this app", then "propose flows", in Claude
  Code, and tell me whether the setup was clear and the proposals sensible.
- Known limits (ADR-0029): a link that changes data behind an innocent path would be followed; apps that
  navigate with buttons show fewer pages.
- M1 work is committed on `m1-mcp-core` up to slice 4a; this slice is not committed yet.
