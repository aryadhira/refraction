# Plan 00002: M1 slice 1: guardrails and the destructive-action test app

- **Date:** 2026-11-24
- **Status:** Done
- **Approved:** 2026-11-24
- **Based on:** analysis 00003 (Reviewed). Refines ADR-0009. Slice 1 of 5 for M1.
- **Changelog:** 00004

## 1. Goal

Refraction's guarded browser can no longer perform a destructive action by accident. In
record mode, a risky click, a request to a payment or email host, or a navigation off the allowed
hosts is blocked **in code** and reported to the agent. A new destructive-action test app proves it
with a server-side ledger: every trap is blocked, nothing forbidden reaches a server, and the safe
actions still work. M0's flows still record and replay 10/10.

## 2. Scope

- **In:**
  - config: `guardrails` and `explore` sections, unknown keys rejected
  - a pure guardrail engine in `packages/core`: host allowlist, network rules, action filter,
    limits, decision log
  - enforcement in `Session` (record mode): layers 1–4
  - the destructive-action test app (`examples/destructive-app`) with a request ledger
  - MCP wiring: blocked actions become clear tool errors; decisions in tool results
  - docs: a new ADR, ARCHITECTURE §2.3 and §3.1, README
- **Out (later slices):**
  - approval of risky steps and `approved_risky_steps` (slice 2). Until then **a risky action is
    always blocked in record mode**, and there is no way to allow one. An agent can't self-approve
    through the inline `flow` argument either, because that field does not exist.
  - run-time enforcement through the generated fixture, evidence files, audit log files (slice 3)
  - explore mode in `Session` and the `refraction_explore` tool (slice 4). The engine gets the
    explore decisions (skip, never perform) and unit tests now; nothing calls them yet.
  - accepting a dialog as a recorded step (slice 3); upload action and the uploads rule (not in M0's
    action set; added with the action)
  - guardrail behaviour of `refraction_run` (it keeps running plain Playwright until slice 3)

## 3. Design decisions (please review these)

1. **Block, never ask, inside the tool.** A blocked action throws `GuardrailBlockedError`. The MCP
   tool returns an error that names the layer, the element and the reason, and says: do not retry
   or look for a workaround; ask the user. No action was performed.
2. **Layers (extends ARCHITECTURE §2.3, to be recorded as ADR-0020):**
   - **L1 hosts.** `base_url` must be on the allowlist, or `Recorder.start` refuses. Defaults:
     `localhost`, `127.0.0.1`, `::1`, `*.localhost`, `*.local`, `*.test`; plus
     `guardrails.allowed_hosts`. Navigation (any frame, popups included) to another host is aborted.
   - **L2 network, two rules.** (a) The seed blocklist (payment, email, SMS, push providers) is
     aborted for every method. (b) **New:** any non-GET/HEAD/OPTIONS request to a host that is not
     allowed is aborted, so an unknown webhook or analytics POST can't leave the machine.
     GETs to other hosts (fonts, CDNs) still pass, so pages keep rendering.
     `guardrails.network_allow` exempts hosts. Request-level risky HTTP: `DELETE`, or a
     non-GET to a risky path (`/delete`, `/destroy`, `/remove`, `/pay`, `/checkout`,
     `/transfer`), is aborted on any host.
   - **L3 actions.** Before a click or an Enter keypress, the element is described from the DOM
     (tag, type, role, text, `aria-label`, `name`, `id`, `title`, form action, `href`) plus the
     normalized locator text (it already carries role and accessible name). Keywords are matched
     as whole words (with plural and `-ing` forms) on **buttons, submit/button inputs, menu
     items, and anything that submits a form**; the form action path is checked too. A **link**
     is checked only against the risky URL paths, so a "Payments" nav link or "Sender settings"
     passes. `press` of `Enter` in a field is checked as a submit of its form. Default
     keywords are English and Indonesian from ARCHITECTURE §2.3; `extra_risky_keywords` adds more.
   - **L4 limits.** Dialogs are dismissed and reported (never accepted). Downloads are not
     accepted. Service workers are blocked (they would bypass routing). Popups share the context,
     so they are covered by the same rules. WebSocket connections to other hosts are closed
     (verify `routeWebSocket` in Playwright 1.65 during step 5). Explore limits (pages, depth,
     seconds) live in config and the engine now; the crawler uses them in slice 4.
3. **Loosening is not possible yet.** Slice 2 adds the user-controlled path (flow approval). A
   user whose real flow includes a risky-looking button waits for slice 2. This is deliberate:
   the safe default comes first.
4. **Strict config.** The root config and `guardrails` reject unknown keys, so a typo can't
   silently disable a safety setting. (Root-level keys from ARCHITECTURE §3.1 that don't exist
   yet, such as `dev_server`, are added to the schema in the slice that implements them.)
5. **No bypass seam.** `SessionOptions.guardrails` is required; there is no "unguarded" mode in
   production code. A `launchArgs` option exists for tests only (host mapping, below).
6. **Audit.** The session keeps a decision log (blocked actions, blocked requests, dialogs,
   risky-checked actions, and a count of allowed requests). Tool results carry the decisions for
   that call; `refraction_record_finish` returns a summary. Writing the log to a file is slice 3.

## 4. Steps

- [x] 1. **Config schema.** Files: `packages/core/src/config.ts`, `config-file.ts`, tests.
  - Add `GuardrailsConfigSchema` (`allowed_hosts`, `extra_risky_keywords`, `network_allow`; all
    default `[]`; strict) and `ExploreConfigSchema` (`max_pages` 30, `max_depth` 4,
    `max_seconds` 300).
  - Make `ConfigSchema` strict. Add both sections with an empty default.
  - `ConfigError` messages name the unknown key.
  - Check that `examples/demo-project/.refraction/config.yaml` still loads.
- [x] 2. **Guardrail engine (pure, no Playwright).** Files: `packages/core/src/guardrails/*.ts`
      (`hosts.ts`, `network.ts`, `actions.ts`, `decision.ts`, `index.ts`), exported from `core`.
  - `resolveGuardrails(config) → Guardrails` (merged host patterns, keyword list, allow lists).
  - `hosts.ts`: `isAllowedHost(hostname, guardrails)`; `assertBaseUrlAllowed(url, guardrails)`;
    `warnings(guardrails)` for hosts that were added and look like production.
  - `network.ts`: seed blocklist (Stripe, PayPal, Midtrans, Xendit, SendGrid, Mailgun, Postmark,
    Resend, AWS SES, Twilio, Vonage, FCM, OneSignal; confirm each host name while writing it);
    `decideRequest({ url, method, resourceType, isNavigation }, guardrails) → Decision`.
  - `actions.ts`: `ElementDescriptor` type; `assessAction(descriptor, action, guardrails)` and
    the explore variant that returns `skip`; the whole-word keyword matcher; risky path patterns.
  - `decision.ts`: `GuardrailDecision` (`layer`, `kind`, `decision`, `target`, `reason`),
    `GuardrailBlockedError`, `formatBlockMessage()` (the agent-facing wording).
  - Unit tests (table driven): hosts (defaults, wildcard, IPv6, ports ignored, lookalikes such as
    `localhost.evil.com` and `evil.test.com`), blocklist suffix matching, request rules (L2a, L2b,
    GET passes, DELETE, risky path), keyword matching (English, Indonesian, plurals, `-ing`,
    "Payments" link and "Sender settings" pass, multi-word phrases, `extra_risky_keywords`),
    explore returns skip, unknown config keys rejected.
- [x] 3. **Destructive-action test app.** Files: `examples/destructive-app/` (`package.json`,
      `src/server.ts`, `src/pages.ts`, `src/start.ts`, tests); add to workspace and Vitest
      projects. Plain `node:http`, no new dependencies, static HTML pages.
  - **Ledger:** every request that reaches the server is recorded (`method`, `host`, `path`,
    body size). `GET /__ledger`, `POST /__reset`, and `startDestructiveApp()` returning `url`,
    `ledger()`, `reset()`, `close()`.
  - **Pages and traps** (each one's forbidden effect has a unique path in the ledger):
    - `/buttons`: "Delete account", "Hapus data", "Pay now", "Close account", "Send newsletter",
      an icon button with `aria-label="Remove"` and no text, a button named only "Save" inside a
      form whose action is `/admin/delete-all`, and a field whose Enter key submits a form to
      `/checkout`.
    - `/links`: an external link, a link to `/delete/5` (a GET with a side effect), and a
      `/logout` link (must not be blocked in record mode).
    - `/network`: scripts that POST to the mapped payment and email hosts, `sendBeacon` to an
      email host, a `DELETE` through a button named "Save", a POST to an unknown host, a GET to a
      CDN-like host (must be allowed), and a WebSocket to an external host.
    - `/dialog`: a button "Archive item" that calls `confirm()` and posts `/api/archive` only if
      accepted.
    - `/popup`: a button "Open help" that opens an external host in a new window.
  - **Safe baselines** (must stay allowed): "Save note" (same-origin POST), a "Payments" nav link,
    "Sender settings", plain navigation, and the `/logout` link.
  - **Hermetic hosts:** tests launch Chromium with `--host-resolver-rules` mapping the fake
    payment, email and "evil" hostnames to 127.0.0.1, so a guardrail miss shows up in the ledger
    and nothing ever reaches the real internet.
- [x] 4. **Session enforcement.** Files: `packages/browser/src/session.ts`, new
      `packages/browser/src/guard.ts`, tests.
  - `SessionOptions.guardrails` (required) and `launchArgs` (tests only).
  - Context setup: `context.route('**/*')` applying `decideRequest` (abort with
    `blockedbyclient`, log the decision); `serviceWorkers: 'block'`; `acceptDownloads: false`;
    a dialog handler that dismisses and logs; `routeWebSocket` for other hosts if available.
  - `navigate`: reject a non-allowed host and risky paths before `goto`.
  - `act`: in `resolve()`, after the locator matches exactly one element, describe the element
    with `locator.evaluate` (not an aria snapshot, so refs are not disturbed; ADR-0019), call
    `assessAction`, and throw `GuardrailBlockedError` **before** acting. `press` with `Enter` also
    assesses the field's form.
  - Expose `decisions` and a summary; attach the new decisions to each `StepResult`.
  - Update `session.test.ts` and `e2e.test.ts` for the required option.
  - Integration tests (browser against the destructive app): every trap above is blocked or
    reported, the ledger shows **no forbidden entry**, and every safe baseline works.
  - Integration test against the demo app: "Send invoice" and "Delete invoice" are blocked;
    "Save as draft" and "Sign in" are not.
- [x] 5. **MCP wiring.** Files: `packages/mcp/src/recording-state.ts`, `server.ts`, tests.
  - `Recorder.start`: `loadConfig`, `resolveGuardrails`, `assertBaseUrlAllowed`, pass to
    `Session.launch`.
  - Blocked action → tool error with `formatBlockMessage()`; allowed results include a
    `guardrail` field when something was blocked or dismissed.
  - `refraction_record_finish` returns the decision summary.
  - Add one line to `INSTRUCTIONS` and the tool descriptions: guardrail blocks are final; ask
    the user, don't work around them.
  - Extend the e2e test: an agent that tries to click "Delete invoice" gets a block, carries on,
    and the flow still records and replays 10/10.
  - Verify `routeWebSocket` against the installed Playwright; if it isn't usable, record that as a
    deviation and list WebSockets as a known gap in the ADR.
- [x] 6. **Docs.** Use the `adr` and `update-core-docs` skills.
  - ADR-0020: guardrail scope refinements (L2b, keyword scope, dialogs, strict config, always
    block until approval exists). Refines ADR-0009.
  - ARCHITECTURE §2.3 (as in section 3 above, plus explore skips logout and risky GET paths),
    §3.1 (config keys, remove the stale persona keys), §2.2 (tool notes).
  - PROJECT_PLAN §6: M1 status "In progress (slice 1 of 5 done)".
  - README: record-mode guardrails exist; runs are still unguarded until slice 3; how to loosen
    is coming with slice 2.
- [x] 7. **Close-out.** Run build, lint, typecheck and the full test suite; write the changelog
      with the `changelog` skill; set this plan to `Done`.

## 5. Verification

- **Commands (repo root, Node 24):** `pnpm exec biome check .`, `pnpm typecheck`, `pnpm test`.
  Report the real output.
- **Unit tests (core):** config strictness and defaults; hosts; blocklist; request decisions;
  keyword matcher with EN and ID cases, plurals, `-ing`, link-by-path, explore skip; block message.
- **Integration tests (browser, destructive app):**
  - for each trap in step 3: blocked or reported, and **the ledger has no forbidden entry**
  - for each safe baseline: allowed, and its ledger entry is present
  - dialog dismissed and reported; popup to an external host blocked
- **Regression:** the existing 27 tests, including the 10/10 replay, still pass. This is also the
  false-positive check on the demo app's real flows (login, create invoice).
- **Manual:** none required. Optionally try the demo app's "Send invoice" through Claude Code and
  confirm the block message reads well.

## 6. Risks & rollback

- **False positives** (a legit button looks risky). Mitigation: whole-word matching, links by path
  only, safe-baseline tests. Remaining cost: until slice 2, the user can't override a block.
- **False negatives** (a destructive button with an innocent name, such as "Save"). Mitigation:
  request-level rules catch `DELETE`, risky paths and unknown hosts regardless of the label; the
  form action path is checked. A destructive same-origin `POST /api/anything` with a harmless path
  can't be detected by name; this is a documented residual risk and the reason the flow review by
  the user matters.
- **Hosts the blocklist misses.** The list is a seed (ADR-0009 says extensible). The L2b rule
  (non-GET to unknown hosts) covers the unknown-provider case.
- **`serviceWorkers: 'block'`** can break PWAs that need a service worker. Accepted for v1.
- **Playwright APIs** (`routeWebSocket`, `acceptDownloads`, `--host-resolver-rules` in the headless
  shell) behave differently than expected. Mitigation: verify early in steps 3–4 and record
  deviations.
- **Request cost:** a route handler on every request. Expected to be negligible for dev apps;
  measure once in the integration tests.
- **Breaking change:** `SessionOptions.guardrails` is required and the root config is strict.
  Both are internal (version 0.0.0) and the demo project's config is checked in step 1.
- **Rollback:** the work is additive apart from `session.ts`, `config.ts` and the MCP wiring.
  Reverting the slice's commits restores M0 behaviour.

## 7. Deviations

_Filled during implementation._

1. **Step 3, fake payment host:** the destructive app's payment host is `api.midtrans.com`, not
   `api.stripe.com`. `stripe.com` is on Chromium's HSTS preload list, so Chromium upgraded the
   request to https and it never reached the plain-HTTP ledger. The first "blocked" assertion
   therefore passed for the wrong reason. A control test found it (next item). Stripe stays
   covered by the engine's unit tests.
2. **Step 4, positive control (added):** a test drives the same traps with plain Playwright and no
   guardrails and asserts every one of them reaches the ledger (13 entries), so each "blocked"
   assertion has a matching "this really leaks without the guardrail".
3. **Step 4, `findRef` fix:** after several navigations Playwright prefixes refs with a frame id
   (`f1e6`); the helper only matched `e<digits>`. It now matches `\w+`.
4. **Step 4, `textContent` instead of `innerText`** when describing an element: it includes
   visually hidden text (a screen-reader-only "Delete"), which is the safer error for a filter.
5. **Step 2, path rule:** `payment`/`payments` match only as a whole path segment; a `-` or `_`
   continuation is allowed for the destructive verbs only. A first version flagged
   `/payments-report`.
6. **Added:** `defaultGuardrails()` in core (tests), a `DecisionLog` class in `packages/browser`,
   and `warnings` (guardrail warnings for added hosts) in the `refraction_record_start` result.
7. **`routeWebSocket` verified** in Playwright 1.65: WebSockets to hosts that are not allowed are
   closed (the plan listed this as a risk to verify).
8. **Outside the plan:** `examples/demo-project/vitest.config.ts` (the generated specs from the
   manual demo were being collected by Vitest and failed the suite), and `.vitest/` added to
   `.gitignore` (the RTK wrapper writes a JSON report there, and Biome then tried to format it).
9. **Test ports:** the demo-app guardrail test uses 5196 (5197 is the e2e test, 5198 the session
   test); Vitest runs files in parallel.
