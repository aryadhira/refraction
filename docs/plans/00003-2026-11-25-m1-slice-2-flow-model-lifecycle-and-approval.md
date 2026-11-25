# Plan 00003: M1 slice 2: flow model, lifecycle and approval

- **Date:** 2026-11-25
- **Status:** Done
- **Approved:** 2026-11-25
- **Based on:** analysis 00004 (Reviewed). Refines ADR-0005, ADR-0008, ADR-0009, ADR-0020. Slice 2 of 5 for M1.
- **Changelog:** 00005

## 1. Goal

Flows live as YAML files in the user's repo with a lifecycle, and only the **user** can move them
forward. The agent saves a flow as a draft; the user approves it (through the host's own prompt when
possible, otherwise through a two-step chat confirmation); recording needs an approved flow whose
content still matches what was approved. A user-approved risky step lets exactly that step do its
risky action, including accepting its `confirm()` dialog, and nothing else. Proven end to end on
the demo app and the destructive app.

## 2. Scope

- **In:**
  - flow files `.refraction/flows/<id>.yaml`: schema, content hash, lifecycle rules, store
  - tools `refraction_flow_save`, `_list`, `_get`, `_approve`, `_delete`
  - `refraction_record_start` by `flow_id`; `record_finish` moves the status; `refraction_run` runs
    active flows by default
  - approval by elicitation (when the host declares it) with the two-step chat fallback
  - approved risky steps in `Session` (action filter and request-level risky HTTP, per step)
  - recorded dialog accept inside an approved risky step, and its codegen
  - recording gains `flow_hash` and `risky_actions`
  - docs: three ADRs, ARCHITECTURE §2.1, §2.2, §2.3, §3.1, README
- **Out (later slices):**
  - run-time guardrails and evidence (slice 3); marking flows `stale` from run results (slice 3:
    the pure `markStale` function is built and tested here, nothing calls it yet)
  - `init`, `check_env`, `explore`, the agent rule writer, smoothing the login-flow approval (slice 4)
  - a `reset_command` between runs (slice 3). Flows that change data can't replay repeatedly until
    then; the approval proof uses an idempotent trap for that reason.
  - preserving YAML comments (decided: hand edits are detected by the hash)
  - migrating M0 recordings (re-record them)

## 3. Design

1. **Flow file** (`.refraction/flows/<id>.yaml`, `_login.admin.yaml` for login flows):

   ```yaml
   id: create-invoice
   name: Create an invoice
   persona: admin
   kind: flow # flow | login
   status: active # draft | approved | active | stale
   priority: normal # critical | high | normal
   description: ...
   preconditions: [Customer "Acme Corp" exists]
   steps:
     - { id: s1, do: Open the Invoices page, expect: [The page title "Invoices" is visible] }
   source: { generated_by: agent, derived_from: [code:app/invoices/new/page.tsx] }
   approval:
     content_hash: v1:sha256:…
     approved_at: 2026-11-25T10:00:00Z
     via: elicitation # elicitation | chat
     user_said: "yes, go" # chat only
     approved_risky_steps: [s4]
   ```

   No `spec:` field (derivable from the id). `status` and `approval` are **never accepted from tool
   input**; only Refraction's own code sets them.
2. **Content and hash.** Content is `persona`, `kind`, `preconditions` and the steps (`id`, `do`,
   `expect`). The hash is SHA-256 of canonical JSON (sorted keys, trimmed strings), prefixed
   `v1:sha256:` so the scheme can change. `name`, `priority`, `description` and `source` are not part
   of it.
3. **Validity** is computed on every read: a flow with status `approved`, `active` or `stale` whose
   `approval.content_hash` is missing or differs from the current content hash is **effectively
   `draft`**, with the reason `edited_after_approval`. Tools show the effective status and say why.
4. **Transitions** (pure functions in `core`):
   - `save`: changed content → `draft` and `approval` cleared; metadata-only change keeps both.
   - `approve`: `draft → approved`. Approving a flow that is already valid only amends
     `approved_risky_steps`. Both need a fresh confirmation.
   - `recordFinished(passed)`: `approved | active | stale → active` if the replay passed, otherwise
     `approved`.
   - `markStale`: `active → stale` (built here, used by slice 3).
   - Recording is allowed for effective `approved`, `active` or `stale` (C1 in the analysis: a
     `stale` flow whose hash still matches needs no new approval).
5. **Approval flow** (`refraction_flow_approve({ flow_id, approved_risky_steps?, confirmation? })`):
   - validates that risky step ids exist in the flow
   - renders the flow in plain language, with the risky steps called out
   - **if** `server.getClientCapabilities()` declares `elicitation`: asks the user through
     elicitation (accept or decline); accept stores `via: elicitation`; decline returns `declined`
     and tells the agent not to retry without asking the user
   - **otherwise:** the first call returns `needs_user_confirmation` with the rendered text and a
     one-time token (in server memory, 10 minutes, bound to the current hash); the agent shows the
     text to the user; the second call passes `{ token, user_said }` and stores `via: chat` plus the
     user's reply. A flow edited in between invalidates the token.
   - The tool description and server instructions say the agent must never approve without the
     user's explicit confirmation.
6. **Approved risky steps in `Session`** (`SessionOptions.approvedRiskySteps`, filled only by
   `Recorder.start` from a hash-valid approval):
   - the action filter gets `stepApproved` for actions tagged with an approved step id, and
     `navigate` to a risky path is allowed in that step
   - `decideRequest` takes `{ allowRiskyHttp }`, true only while the current step is approved. It
     lifts **only** the risky-HTTP rule (layer 3). Hosts and providers (layers 1 and 2) are never
     lifted.
   - every risky action allowed this way is logged and saved in the recording as
     `risky_actions: [{ step_id, target }]`, and returned by `record_finish` so the agent shows it to
     the user (an agent could tag a different risky action with an approved step id; this makes it
     visible and reviewable).
7. **Dialogs.** A dialog is **accepted** only while an approved risky action is being performed;
   the recorder saves a `dialog` entry (before that action's entry, which is the order in which they
   happen) and codegen emits `page.once('dialog', (dialog) => dialog.accept());` before the action.
   Every other dialog is dismissed as today.
8. **Recording and spec.** `Recording` keeps its flow snapshot and gains `flow_hash` and
   `risky_actions`. Specs stay regenerable from the recording alone.
9. **Tools.**
   - `refraction_flow_save({ flow })` → id, effective status, whether content changed, next step
     ("show the user, then call `refraction_flow_approve`"). The persona must exist in the config.
   - `refraction_flow_list({ status?, persona? })` → id, name, persona, kind, effective status,
     reason if edited, priority, step count. A file that fails to parse is listed with its error,
     never crashes the listing.
   - `refraction_flow_get({ flow_id })` → the flow, effective status, approval summary, whether a
     recording and spec exist.
   - `refraction_flow_delete({ flow_id })` → removes the YAML and the recording and spec Refraction
     generated for it. Git is the safety net.
   - `refraction_record_start({ flow_id })` → refuses a flow that is effectively `draft`, with a
     message that says what to do; returns the steps in plain language.
   - `refraction_record_finish` → writes files, replays once, then sets `active` or `approved`.
   - `refraction_run({ flow_ids?, repeat_each? })` → default is all effective-`active` flows; an
     id that isn't active is an error naming its status.

## 4. Steps

- [x] 1. **Core: flow file model (pure).** Files: `packages/core/src/flow-file.ts`,
      `flow-lifecycle.ts`, `flow-render.ts`, tests.
  - Base content schema shared by `FlowSchema` and the file schema (Zod 4: don't `.extend` a schema
    that has refinements; define the object once and derive both).
  - `FlowFileSchema` with the fields in section 3; `contentHash()`; `effectiveStatus()`;
    `saveFlow`, `approveFlow`, `recordFinished`, `markStale`, `canRecord`; `renderForApproval()`.
  - Tests: canonical hash (key order, whitespace, metadata not included); validity after an edit;
    every transition and every refusal; amending risky steps; unknown risky step ids; the rendering
    includes expectations and calls out risky steps.
- [x] 2. **Core: flow store.** Files: `packages/core/src/flow-store.ts`, tests.
  - `readFlow`, `writeFlow` (temp file + rename), `listFlows` (tolerates unparsable files),
    `deleteFlow`; paths from the id; ids that could escape the folder are rejected.
  - Tests on a temp directory: round trip, listing with a broken file, hand-edited content
    detected as draft, delete.
- [x] 3. **Recording and codegen.** Files: `packages/core/src/recording.ts`,
      `packages/browser/src/recorder.ts`, `packages/codegen/src/spec.ts`, tests.
  - `Recording` gains `flow_hash`, `risky_actions` (default `[]`) and the `dialog` entry
    (`{ type: 'dialog', step_id, action: 'accept', message }`); `buildRecording` takes them.
  - Codegen emits the `page.once('dialog', …)` line (message as a one-line comment) before the
    action that follows it. Golden tests, including that a dismissed dialog produces no line.
- [x] 4. **Session: approved risky steps and dialog accept.** Files:
      `packages/browser/src/session.ts`, `packages/core/src/guardrails/network.ts`, tests;
      `examples/destructive-app` gets an `/orders` page.
  - `approvedRiskySteps` option; `decideRequest(req, g, { allowRiskyHttp })`; the action filter's
    `stepApproved`; the `navigate` risky-path check respects it.
  - Dialog handler accepts only while an approved risky action runs, records the `dialog` entry and
    the `risky_actions` item.
  - Destructive app `/orders`: "Delete order 7" behind `confirm()` that sends an idempotent
    `DELETE /api/orders/7`, next to "Pay now" and a button named only "Save" that posts to
    `/admin/delete-all`.
  - Integration tests (ledger): with step `s2` approved, "Delete order 7" is clicked, the dialog is
    accepted and the `DELETE` reaches the ledger once; "Pay now" in the same step, the "Save" form,
    a request to a provider host and an unknown-host POST are still refused; the same click in an
    unapproved step is still refused; a dialog on an unrelated action is dismissed. Control test:
    plain Playwright reaches the same `DELETE`.
- [x] 5. **MCP: approval module.** Files: `packages/mcp/src/approval.ts`, tests.
  - Prototype first against the SDK (2.4.0). The tool callback context has `ctx.mcpReq.elicitInput`
    (2025-era push) and the 2026-07-28 era uses `inputRequired(...)`; `server.getClientCapabilities()`
    reports what the host declared. Implement what the SDK's own client can exercise under the
    protocol era it negotiates, and record in Deviations which era(s) are covered.
  - Elicitation path, two-step chat path (token, expiry, hash binding, single use), decline.
  - Tests with the SDK client declaring `elicitation` (accept, decline, cancel) and without it.
- [x] 6. **MCP: tools and recorder.** Files: `packages/mcp/src/server.ts`,
      `packages/mcp/src/recording-state.ts`, `packages/mcp/src/flows.ts`, tests.
  - The five flow tools; `record_start` by `flow_id`; `Recorder.start` loads the flow, checks
    `canRecord`, passes the approved steps; `record_finish` writes the recording with `flow_hash`
    and `risky_actions`, updates the flow file, returns the status and risky actions; `run` default.
  - Update the server instructions and tool descriptions (workflow: save → show the user → approve →
    record).
  - Update the existing e2e (M0 flows now go through save and approve) and the recorder tests.
- [x] 7. **End-to-end proof.** Files: `packages/mcp/test/e2e.test.ts`, a second gitignored project
      folder under `examples/demo-app/` (so `@playwright/test` resolves).
  - Through the real server with the SDK client:
    1. recording an unapproved flow is refused; saving, then approving through elicitation
       (accept) lets it record; the chat path works for a client without elicitation;
    2. editing an approved flow's steps (saving different content) sends it to `draft` and
       recording is refused again; editing the YAML by hand does the same;
    3. a decline leaves the flow `draft`;
    4. a flow with an approved risky step on the destructive app records, the replay passes, the
       spec contains the dialog accept, and `record_finish` lists the risky action;
    5. a risky action in another step of the same flow is still blocked;
    6. `refraction_run` runs only active flows;
    7. the M0 flows (login, create invoice) still replay 10/10.
- [x] 8. **Docs.** `adr` and `update-core-docs` skills; README and `examples/demo-project`.
  - ADR-0021 approval = content hash + confirmation path (refines ADR-0008, ADR-0009).
  - ADR-0022 flow YAML is the source of truth; the recording keeps a snapshot and a hash (refines
    ADR-0005).
  - ADR-0023 dialogs are accepted only inside a user-approved risky step (refines ADR-0020).
  - ARCHITECTURE §2.1 (validity and the stale rule), §2.2 (tool table), §2.3 (record mode with
    approval), §3.1 (flow example without `spec`, `approval` block); PROJECT_PLAN §6 status; README
    (the demo prompt and the new workflow).
- [x] 9. **Close-out.** Biome, typecheck, full tests; changelog; set this plan to `Done`. List the
      manual host test for the user (below).

## 5. Verification

- **Commands (repo root, Node 24):** `pnpm exec biome check .`, `pnpm typecheck`, `pnpm test`.
  Report the real output.
- **Unit (core):** hash and canonicalization, validity, every transition, rendering, store behavior
  including a broken file and path safety.
- **Integration (browser, destructive app):** approval lifts exactly one step; a ledger with one
  expected `DELETE`, no other forbidden entry; control test shows the same click leaks without
  guardrails.
- **MCP:** approval module with and without the elicitation capability; the full e2e above.
- **Regression:** the existing 133 tests, adjusted only where `record_start` changed.
- **Manual, by the user, in real hosts (cannot be automated here):** in Claude Code (and Cursor or
  Codex if available): ask the agent to save and approve a flow and check that the host shows the
  approval prompt with the plain-language text; decline it and check nothing is approved; on a host
  without a working prompt, check that the two-step chat flow is understandable. Report what you
  see; the plan's Deviations records it.

## 6. Risks & rollback

- **Elicitation behaves differently per host and protocol era.** Mitigation: the chat fallback
  always works; the prototype in step 5 covers what the SDK can exercise; the manual test covers
  real hosts. Cursor in particular has reports of a prompt that doesn't render. If a host's prompt
  hangs, the user can still decline it; document it.
- **The chat fallback is an honor system.** An agent can make both calls back to back. It is
  auditable (the stored reply) and the integrity part still holds. Stated in ADR-0021.
- **An agent tags a different risky action with an approved step id.** Mitigated by visibility
  (`risky_actions` in the recording and in `record_finish`), not prevented. In ADR-0021.
- **Hash scheme changes** would invalidate approvals: the `v1:` prefix lets a later version
  recognise old hashes.
- **A hand-edited or broken YAML** must never crash a tool: listing tolerates it, and `record_start`
  reports the parse error.
- **Mutating flows can't replay repeatedly** until the reset hook (slice 3). The approval proof
  uses an idempotent trap; the README says to expect this.
- **Breaking, internal:** `record_start` no longer takes an inline flow; M0 recordings need
  re-recording. Version 0.0.0, no users.
- **Rollback:** additive in `core` (new files); `session.ts`, `network.ts`, `recording.ts`,
  `spec.ts` and the MCP server change. Reverting this slice's commits restores slice 1.

## 7. Deviations

_Filled during implementation._

1. **Step 4, one element per approved step (tightening, not in the plan).** The plan's §3 item 6
   gave an approved step permission for any risky action tagged with its id, yet its test list said
   "Pay now in the same step is still refused". Those contradict each other. A step is one user
   action, so an approval now allows risky actions on **one element**: the first risky element used
   in the step (repeating it is fine). A different risky element in the same step is refused with
   "step s2 was approved for another element". Reason: otherwise an agent could tag any risky
   action with an approved step id. The same click in an unapproved step, and any other risky
   element, stay refused.
2. **Step 6, unknown step ids are an error (added).** `refraction_act` and `refraction_expect` check
   that `step_id` belongs to the flow being recorded; an invented step id would have escaped the
   approval and had no text in the spec.
3. **Step 5, which protocol eras are tested where.** A plain `McpServer.connect` serves only the 2025
   era, and the SDK client defaults to `versionNegotiation: 'legacy'` (even `'auto'` fell back to
   legacy in-memory, so my first "2026" in-memory tests silently ran on the 2025 path). So
   `approval.test.ts` covers the 2025 push request in-memory, and the 2026-07-28 multi-round-trip is
   proven in `approval-e2e.test.ts` against the built server over stdio with the client pinned to
   `2026-07-28`. Both eras pass.
4. **Step 6, small additions:** `specFileNameFor` in codegen (the tools need a flow's spec name
   without a recording); agent-facing `.describe()` text moved into the shared flow schema; an
   already-approved flow with exactly the same risky steps answers "nothing to do" without asking
   the user again; the elicitation form needs the box ticked (default off), so a bare "Accept" is
   not an approval.
5. **Step 7, project folder and dependencies:** the approval e2e project lives in
   `examples/demo-app/.refraction-e2e-approval/` (`.gitignore` pattern widened to
   `.refraction-e2e*/`), and `refraction-mcp` has `@refraction/destructive-app` as a dev dependency.
   The destructive app has no login, so the persona is "logged in" with an empty storage state.
6. **Known window (for ADR-0021):** in the 2026 round-trip the flow is read again on the second
   round; the tool checks the hash again before writing the approval, so an edit between the two
   rounds is refused, but the user was shown the earlier text.
