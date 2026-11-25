# Changelog 00004: M1 slice 1: guardrails and the destructive-action test app

- **Date:** 2026-11-24
- **Plan:** 00002
- **Analysis:** 00003
- **Type:** feature

## Summary

Recording is now guarded in code. A risky click, a request to a payment or email provider, a write
to an unknown host and a navigation off the allowed hosts are all refused, and the agent is told
not to work around it. A new destructive-action test app with a request ledger proves that nothing
forbidden reaches a server, and that safe actions still work. M0's flows still record and replay
10/10.

## Changes

### MCP & packages (`packages/*`)

1. `packages/core`: new config sections. `guardrails` (`allowed_hosts`, `extra_risky_keywords`,
   `network_allow`) and `explore` (`max_pages` 30, `max_depth` 4, `max_seconds` 300). The root
   config, `guardrails` and `explore` now **reject unknown keys**, so a typo is a clear error
   instead of a silently dropped safety setting.
2. `packages/core/src/guardrails/`: a pure engine (no Playwright).
   - `hosts.ts`: the allowlist (`localhost`, `127.0.0.1`, `::1`, `*.localhost`, `*.local`,
     `*.test` plus config), `assertBaseUrlAllowed`, and warnings for added hosts that look public.
   - `network.ts`: the provider blocklist (Stripe, PayPal, Midtrans, Xendit, SendGrid, Mailgun,
     Postmark, Resend, AWS SES, Twilio, Vonage, FCM, OneSignal), `decideRequest`, and the risky
     path rule.
   - `actions.ts`: `assessAction` with the whole-word keyword matcher (English and Indonesian,
     plural and "-ing" forms), form-action and Enter-to-submit checks, links judged by host and
     path only, and an explore variant that returns `skipped`.
   - `decision.ts`: decision types, `GuardrailBlockedError`, and `formatBlockMessage`, the wording
     the agent reads. `resolve.ts`: `resolveGuardrails` and `defaultGuardrails`.
3. `packages/browser`: `Session` enforces layers 1 to 4. `SessionOptions.guardrails` is required,
   so there is no unguarded session.
   - `context.route` applies `decideRequest` to every request (abort with `blockedbyclient`);
     WebSockets to hosts that are not allowed are closed; service workers are blocked; downloads
     are not accepted; dialogs are dismissed and logged. All of it covers popups.
   - Before a click or an Enter keypress the element is described through `locator.evaluate` (not
     an aria snapshot, which would invalidate refs) and judged. A risky action throws
     `GuardrailBlockedError` before anything happens. `navigate` refuses other hosts and risky
     paths.
   - `DecisionLog` records decisions; each `StepResult` carries the decisions made during the call.
   - `findRef` now accepts frame-prefixed refs such as `f1e6`.
4. `packages/mcp`: `Recorder.start` checks `base_url` against the allowlist before launching a
   browser and passes the guardrails to the session. Blocked actions come back as tool errors
   starting with "BLOCKED by Refraction guardrail layer N". `refraction_act` and `refraction_expect`
   add a `guardrail` field when something was blocked or dismissed; `refraction_record_finish`
   returns a decision summary; `refraction_record_start` returns guardrail `warnings`. The server
   instructions and the `refraction_act` description say a block is final.
5. `examples/destructive-app` (new): a deliberately dangerous app on plain `node:http` with a ledger
   of every request that reaches it (`GET /__ledger`, `POST /__reset`). Traps: risky buttons in
   English and Indonesian, an icon button with only an `aria-label`, a "Save" button in a form that
   posts to `/admin/delete-all`, Enter-to-submit to `/checkout`, an external link, a link to
   `/delete/5`, POSTs and a beacon to payment and email hosts, a `DELETE` behind an innocent label,
   a POST to an unknown host, a WebSocket, a `confirm()`, and a popup. Safe baselines: "Save note",
   "Sender settings", a "Payments" link, "Sign out", and a plain GET to a CDN host.
6. `examples/demo-project/vitest.config.ts`: stops Vitest from collecting the generated Playwright
   specs the manual demo writes into that folder (they were failing the suite).

### Docs / Infra

1. `docs/DECISIONS.md`: ADR-0020 (guardrail scope: network rules for unknown hosts, keyword scope,
   dialogs, fail closed until approval exists, strict config). Refines ADR-0009.
2. `docs/ARCHITECTURE.md`: §2.3 rewritten to match what is built, with planned parts marked; §3.1
   config example now matches the strict schema and drops the stale persona keys, with the planned
   keys listed separately; status line.
3. `docs/PROJECT_PLAN.md`: M1 status "slice 1 of 5 done".
4. `README.md`: status, a Guardrails section, and the test count.
5. `docs/analysis/00003`: reviewed, with the measured snapshot sizes. `docs/plans/00002`: Done.
6. `.gitignore`: `.vitest/` (a JSON report written by a local tool wrapper).

## Verification

Run on macOS, Node 24.22.3, pnpm 12.21.0, on 2026-11-24:

1. Build: `pnpm test` builds the MCP bundle first (`dist/index.mjs`, 55 kB) — pass
2. Lint/typecheck: `pnpm exec biome check .` — pass (75 files); `pnpm typecheck` — pass in all 7
   packages
3. Tests: `pnpm test` — **133 passed, 0 failed** in 10 files (27 before this slice). New:
   - `packages/core/test/guardrails.test.ts`: config strictness and defaults; hosts (defaults,
     wildcards, IPv6, lookalikes); blocklist and request rules; risky paths; keyword matching
     (English, Indonesian, plurals, word boundaries); `assessAction` for buttons, forms, Enter,
     links, fields, explore and extra keywords; block message.
   - `packages/browser/test/guardrails.test.ts`: every trap against the destructive app is refused
     or reported and **the ledger holds no forbidden entry**; safe baselines work and the log has no
     notable decision; refuses an unallowed `base_url`; the demo app's "Send" and "Delete" invoice
     buttons are refused while sign-in and "New invoice" work. A **control test** drives the same
     traps with plain Playwright and asserts all 13 leaks do reach the ledger, so the negative
     assertions mean something.
   - `packages/mcp/test/e2e.test.ts`: the real flows trip no guardrail; a risky click while
     recording is blocked with the guardrail message, the invoice is untouched and recording
     carries on; the 10/10 replay still passes.
   - `packages/mcp/test/recorder-guardrails.test.ts`: `base_url` on a disallowed host is refused
     before any browser starts; a config typo is reported.
   - `examples/destructive-app/test/app.test.ts`: the ledger and its control endpoints.

## Breaking changes / migration

- `SessionOptions.guardrails` is required (internal API, version 0.0.0).
- A config with unknown keys no longer loads. The checked-in demo configs are fine. Keys listed in
  ARCHITECTURE §3.1 as planned (`dev_server`, `reset_command`, `portal`) are rejected until their
  slice adds them.
- A flow that needs a risky-looking button (for example "Send invoice") can't be recorded until
  flow approval exists (slice 2).

## Follow-ups

- **Run path (slice 3):** `refraction_run` still executes plain Playwright with no guardrails. The
  generated fixture, run-mode enforcement, evidence and the audit log file are planned there.
  README says so.
- **Flow model (slice 2):** the user-controlled way to approve a risky step.
- **Explore (slice 4):** explore mode in `Session`; the engine already returns `skipped`.
- Accepting a dialog as a recorded, approved step is not possible yet (slice 3).
- Known residual risk: a destructive same-origin write with a harmless label and path can't be
  recognised by name; the flow review by the user is the control.
- `pnpm install` prints "Agent skills awaiting approval: tsdown. Run `pnpm approve`". It doesn't
  affect the build or tests; worth a look when convenient.
