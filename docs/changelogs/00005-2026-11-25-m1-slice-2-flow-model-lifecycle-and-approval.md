# Changelog 00005: M1 slice 2: flow model, lifecycle and approval

- **Date:** 2026-11-25
- **Plan:** 00003
- **Analysis:** 00004
- **Type:** feature

## Summary

Flows are now files in the user's repo (`.refraction/flows/<id>.yaml`) with a lifecycle, and only
the user can move them forward. The agent saves a draft; the user approves it, through the host's own
prompt when it has one, otherwise through a two-step chat confirmation. The approval is tied to a
hash of the flow's content, so any edit sends it back to draft. A user-approved risky step can now
do its risky action, on one element, including accepting its `confirm()` dialog, and nothing else.

## Changes

### MCP & packages (`packages/*`)

1. `packages/core`: flow file model.
   - `FlowFileSchema` (id, name, persona, kind, status, priority, description, preconditions, steps,
     source, `approval`), `FlowSaveInputSchema` (strict: no status or approval can be sent), and
     `contentHash()` (`v1:sha256:…` over persona, kind, preconditions and steps with expectations).
   - `effectiveStatus()`: a flow whose approval is missing or doesn't match its content is a draft,
     with the reason `edited_after_approval` or `no_approval`.
   - Pure lifecycle functions: `saveFlow`, `approveFlow`, `canRecord`, `recordFinished`,
     `markStale` (used by a later slice), and `renderForApproval()`, the plain-language text the user
     reads, with risky steps marked.
   - `flow-store.ts`: `readFlow`, `writeFlow` (temp file then rename, fixed key order, header
     comment), `listFlows` (a broken file is listed with its error), `deleteFlow`. Ids that could
     escape the folder are refused.
   - `FlowSchema` and the file schemas now share one field set (`flowShape`, `checkFlow`), with the
     agent-facing `.describe()` text.
   - `Decision` gets `approvedRisk`; `decideRequest` takes `{ allowRiskyHttp }`, which lifts only the
     risky-HTTP rule (layer 3), never hosts or providers.
   - `RecordingSchema` gains `flow_hash`, `risky_actions` and a `dialog` entry type.
2. `packages/browser`: `Session` takes `approvedRiskySteps` (set only from a hash-valid approval).
   - In an approved step, a risky click is allowed on **one element** (the first used); another risky
     element in the same step is refused ("approved for another element"). The risky-HTTP rule and the
     `navigate` risky-path check are lifted for that step only.
   - The first dialog an approved risky action opens is accepted and recorded (before that action's
     entry); every other dialog is dismissed. `Session.riskyActions` lists what was performed.
3. `packages/codegen`: emits `page.once('dialog', (dialog) => dialog.accept());` before the action
   that opens an approved dialog; `specFileNameFor(flow)`.
4. `packages/mcp`:
   - New tools `refraction_flow_save`, `_list`, `_get`, `_approve`, `_delete` (12 tools in total).
   - `refraction_flow_approve`: when the host declares elicitation, the user is asked directly (2025
     push request, or the 2026-07-28 multi-round-trip result); the form needs a ticked box, and a
     confirmation passed by the agent is ignored. Otherwise it returns `needs_user_confirmation`
     with a one-time token (10 minutes, bound to the content hash and risky steps) and the text to
     show the user; the second call with the token and the user's words approves.
   - `refraction_record_start` takes `flow_id`: it reads the flow file, refuses a draft (with the
     reason, for example "edited after the user approved") and returns the steps to perform.
   - `refraction_record_finish` moves the flow to `active` if the replay passes, otherwise leaves it
     `approved`; it returns `risky_actions_performed` for the user to review. If the flow was edited
     during recording, its status is not changed.
   - `refraction_act` and `refraction_expect` refuse a `step_id` that isn't a step of the flow.
   - `refraction_run` runs **active** flows by default; naming a flow that isn't active is an error.
   - Server instructions and tool descriptions describe the save, show, approve, record workflow.
5. `examples/destructive-app`: `/orders` page with "Delete order 7" behind a `confirm()` and an
   idempotent `DELETE`, next to "Pay now" and a "Save" form that posts to `/admin/delete-all`.

### Docs / Infra

1. `docs/DECISIONS.md`: ADR-0021 (approval is a content hash plus how the user confirmed),
   ADR-0022 (flow files are the source of truth; a recording keeps a snapshot and a hash), ADR-0023
   (dialogs are accepted only inside an approved risky action).
2. `docs/ARCHITECTURE.md`: §2.1 lifecycle and validity rules, §2.2 flow tools, §2.3 approved risky
   steps and dialogs, §3.1 flow file (no `spec`, with `approval`) and what a recording keeps.
3. `docs/PROJECT_PLAN.md`: M1 "slices 1 and 2 of 5 done".
4. `README.md`: Flows and approval section, new tools table, updated demo prompt.
5. `.gitignore`: `examples/**/.refraction-e2e*/`.

## Verification

Run on macOS, Node 24.22.3, pnpm 12.21.0, on 2026-11-25:

1. Build: `pnpm test` builds the MCP bundle first (`dist/index.mjs`, 87 kB) — pass
2. Lint/typecheck: `pnpm exec biome check .` — pass (86 files); `pnpm typecheck` — pass in all 7
   packages
3. Tests: `pnpm test` — **211 passed, 0 failed** in 15 files (133 before this slice). New:
   - `packages/core/test/flow-file.test.ts` and `flow-store.test.ts`: hash canonicalization and what
     it ignores, effective status after hand edits and reverts, every transition and refusal,
     amending risky steps, rendering; store round trip, key order, broken files in a listing, id
     path safety, no temp files left.
   - `packages/codegen/test/spec.test.ts`: the dialog handler comes before its action and a
     dismissed dialog produces no line.
   - `packages/browser/test/approval.test.ts`: with step `s2` approved, the delete is performed (dialog
     accepted, exactly one `DELETE` in the ledger, entries in replay order); a second risky element
     in the step, the same click in another step, providers and unknown hosts stay refused; the
     risky-HTTP rule is lifted for the approved step only; an unrelated dialog is still dismissed;
     with nothing approved the slice 1 behaviour holds. A control test shows the same click leaks
     with plain Playwright.
   - `packages/mcp/test/approval.test.ts`: the elicitation helper in the 2025 era (approve, unticked
     box, decline, cancel, no capability) and the token rules (single use, expiry, bound to flow,
     content and risky steps).
   - `packages/mcp/test/approval-e2e.test.ts`, through the built server over stdio: a draft can't be
     recorded; the chat path with its token rules; hand edits detected and restored; a broken file
     listed; decline, cancel and an unticked box approve nothing; a forged confirmation ignored when
     the host can ask; approval in **both** protocol eras (the client pinned to 2026-07-28 for the
     second); an approved risky step recorded and replayed green with the dialog in the spec, the
     recording and `record_finish`, a ledger with exactly the two expected `DELETE`s and nothing
     else; an unknown step id refused; `refraction_run` running only active flows; an edit taking a
     flow out of the suite; an agent unable to set status or approval; flow deletion.
   - `packages/mcp/test/e2e.test.ts`: the M0 flows now go through save and approve, and still replay
     10/10; the blocked-click scenario still holds.

## Breaking changes / migration

- `refraction_record_start` no longer takes an inline `flow`; it takes `flow_id` of an approved flow.
  The agent workflow is now save, show the user, approve, record. (Internal, version 0.0.0.)
- M0 recordings have no flow file and an older recording shape; re-record them. The checked-in demo
  project is unaffected (its outputs are gitignored).
- `Recording` requires `flow_hash`.

## Follow-ups

- **Manual host test (yours to run; it can't be automated here).** The approval prompt was verified
  against the SDK's own client in both protocol eras, not in real hosts. In Claude Code (and Cursor or
  Codex if you have them): ask the agent to save and approve a flow; check that the host shows the
  prompt with the plain-language text and that the risky step is marked; decline it and check nothing
  is approved (`refraction_flow_get` says draft); on a host whose prompt doesn't show, check that the
  two-step chat confirmation is understandable. Report what you see.
- **Run path (slice 3):** run-time guardrails, evidence and the classifier (which will call
  `markStale`), the reset hook so data-changing flows can replay repeatedly, and the HTML report.
- **Onboarding (slice 4):** `init`, `check_env`, `explore`, the agent rule, and smoothing the login
  flow approval.
- Known limits: the chat confirmation is an honor system (the reply is stored); one action that opens
  several confirmation dialogs needs one step per risky action; in the 2026 round trip the user
  answers about the text shown in the first round, and the tool refuses to store the approval if the
  flow changed since (ADR-0021).
