# Analysis 00004: M1 slice 2: flow model, lifecycle and approval

- **Date:** 2026-11-25
- **Status:** Reviewed
- **Type:** feature
- **Related:** ADR-0005, ADR-0008, ADR-0009, ADR-0018, ADR-0020, analysis 00003, plan 00002; ARCHITECTURE §2.1, §2.2, §3.1; PROJECT_PLAN §5.1 (steps 5–7)

## 1. Context

Slice 1 made recording safe by refusing every risky action, and left one door shut on purpose:
nothing can approve a risky step. Slice 2 builds the flow model that opens it properly. A flow
becomes a file in the user's repo with a lifecycle (`draft → approved → active → stale`), and only
the **user** can move it forward. The hard part is the word "user": the agent calls Refraction's
tools, so "the user approved" must mean something stronger than the agent saying so.

## 2. Current state

- **Flows are inline.** The agent passes a whole flow to `refraction_record_start`
  (`packages/mcp/src/server.ts:39-68`, `recording-state.ts:35-68`). There are no flow files, no
  `status`, `priority`, `approved_risky_steps`, `source` or `approved_by_user_at`
  (`packages/core/src/flow.ts:21-50`). Any agent can record anything.
- **A recording embeds its flow** (`packages/core/src/recording.ts:53-60`). Codegen reads the file
  name, the `// step:` text and the persona from `rec.flow` (`packages/codegen/src/spec.ts:19-20,73-97`).
  The spec path is derived from the flow id, not stored.
- **Approval does not exist in the guard.** `Session.act` always assesses in record mode with no
  approved steps, and `decideRequest` aborts `DELETE` and risky-path writes on every request
  (`packages/browser/src/session.ts`, `packages/core/src/guardrails/network.ts`).
- **`refraction_run` maps `flow_ids` to `<id>.spec.ts`** and, with no ids, runs whatever specs are in
  the folder (`server.ts`). Nothing knows which flows are `active`.
- **Only M0 artifacts exist** (`examples/demo-project/.refraction/recordings/`, gitignored). Nobody
  depends on the current shapes (version 0.0.0).

## 3. Findings

### 3.1 Making "the user approved" mean something

- **The agent can always call `refraction_flow_approve` itself**, and an agent with shell access can
  edit a YAML file. The realistic threat is an agent being over-eager, not hostile. What code *can*
  enforce is **integrity**: if approval stores a hash of the approved content, any later edit
  (including by hand or by the agent) is detected, and the flow falls back to `draft`. That is a
  real guarantee: "this exact text was approved".
- **MCP elicitation lets a server ask the user directly**, through the host's UI, bypassing the
  agent's chat. In `@modelcontextprotocol/server` 2.4.0 there are two forms:
  - the 2025-era push request `ctx.mcpReq.elicitInput(...)` (marked deprecated: it throws on a
    2026-07-28-era request), and
  - the 2026-07-28 multi-round-trip result `inputRequired({ inputRequests: { confirm:
    inputRequired.elicit(...) } })`, read back with `acceptedContent(...)`.
  (Read from the package's type declarations, `dist/mcp-BCJHyo7l.d.mts`.) I don't know which
  protocol era each host negotiates; both paths need a prototype.
- **Host support is reported but unverified by me.** Sources are third-party, not vendor docs:
  - *Claude Code:* supports form-mode elicitation in the CLI (one write-up says v2.1.304 or later,
    and not in the VS Code extension or desktop app). [Nango](https://nango.dev/blog/mcp-elicitation-explained),
    [azukiazusa](https://azukiazusa.dev/en/blog/claude-mcp-tasks-elicitations)
  - *Cursor:* a staff forum reply says yes, but several users report the prompt not rendering or
    being hidden (Windows 3.10.20; macOS 3.17.8; Allow/Deny only visible when the tool row is
    expanded). [forum](https://forum.cursor.com/t/mcp-elicitation-support-immediate-need/116516),
    [forum](https://forum.cursor.com/t/mcp-elicitation-does-not-render-in-the-cursor-agents-window-on-macos/162243)
  - *Codex CLI:* reported to show an inline form (v0.120 or later). [blog](https://codex.danielvaughan.com/2026/04/10/mcp-elicitation-codex-cli/)
  - The spec requires clients to declare the capability at initialization, so the server can check
    it and choose a path at run time.
- **Consequence:** elicitation can be the strong path where it works, but it can't be the only one:
  a host without it (or with a broken UI) would make approval impossible.

### 3.2 An approved risky step needs more than a flag

- Approval has to lift two checks **for that step only**: the action filter (layer 3, per element)
  and the request-level risky-HTTP rule (`DELETE`, risky-path writes), because the click on an
  approved "Delete" triggers a `DELETE` that `decideRequest` aborts today. Host and provider rules
  (layers 1 and 2) must never be lifted by a step approval. The session already tracks the current
  step id (`session.ts`, `stepId`), so attributing requests to a step is possible.
- **Dialogs get in the way.** The demo app's Delete button does `window.confirm(...)` before
  deleting (`examples/demo-app/src/pages/Invoices.tsx:21`), and ADR-0020 dismisses every dialog, so
  an approved Delete step could never complete. Recording and replaying it needs a recorded
  "accept the dialog" (`page.once('dialog', d => d.accept())` emitted before the click), allowed
  only inside an approved risky step. Analysis 00003 deferred this to slice 3; it belongs with
  approval, because without it the approval path can't be tested on the demo app's real flow.

### 3.3 Flow file and recording

- ARCHITECTURE §3.1 makes the flow YAML the source of truth, reviewed by the user, and the recording
  the source specs are regenerated from. Specs must stay regenerable even if someone edits the YAML
  afterwards, and the `// step:` text comes from the flow. A recording that keeps a **snapshot** of
  the flow it was made from, plus a hash, meets both: no dependency on a file that may have changed.
- The `spec:` field in the §3.1 example is derivable from the id; storing it only creates drift.
- Refraction rewriting a YAML file loses hand-written comments if it uses a plain stringify. Users
  are expected to edit flows (PROJECT_PLAN §5.1 step 6), so detecting hand edits matters (hash),
  and comment preservation is a nice-to-have (the `yaml` package has a document API).

### 3.4 Lifecycle details the diagram leaves open

- ARCHITECTURE §2.1 sends `stale → draft`. `stale` means a locator broke, not that the plain-language
  content changed. Forcing re-approval for a UI change is friction for the exact user we target.
  With a content hash, approval stays valid while the hash matches, so a `stale` flow can be
  re-recorded without asking again.
- Editing steps or expectations must send a flow back to `draft` (invariant, PROJECT_PLAN §5 and
  ARCHITECTURE §2.1). Renaming or changing `priority` and `description` should not.
- **Login flows** (`_login.<persona>`, ADR-0018) must exist before any other flow for that persona.
  Under "only approved flows are recorded", the first thing a new user does is approve a login flow.
  It's mechanical (no risky steps, credentials only as placeholders) but it is a step in the 15-minute
  path. `init` (slice 4) is the natural place to make this smooth.
- `refraction_run` should run **active** flows only (ARCHITECTURE §2.1), plus login setups.

## 4. Options

### 4.1 How approval is enforced

#### Option A1: elicitation first, two-step chat fallback (recommended)

- `flow_approve` asks the user through elicitation when the client declares the capability. The
  prompt shows the flow in plain language, its expectations and any risky steps with the reason.
  Accept records `approval.via: elicitation`.
- Without the capability, the first call returns `needs_user_confirmation` with a short-lived
  token held in server memory and an exact script for the agent ("show the user this text and ask
  them to reply yes"). A second call with the token and the user's reply text approves, and the
  reply is stored (`approval.via: chat`, `approval.user_said`).
- Both paths store a content hash. Pros: strong where the host supports it, workable everywhere,
  auditable. Cons: the chat path is still an honor system; more code than A2.
- Effort / risk: M / medium (host behavior needs real testing)

#### Option A2: chat only, one call

- `flow_approve` just trusts the agent. Pros: trivial. Cons: weakest; nothing stops an eager agent
  approving its own flows and risky steps.
- Effort / risk: S / high (for the safety promise)

#### Option A3: out-of-band CLI (`npx refraction approve <flow>`)

- Pros: the agent isn't in the loop (unless it has a shell, which most do). Cons: poor UX for
  non-testers, and not actually agent-proof.
- Effort / risk: M / medium

#### Option A4: elicitation required

- Refuse to approve when the host can't elicit. Pros: strongest. Cons: unusable on hosts where it's
  missing or broken (reported for Cursor, and Claude's desktop app and VS Code extension).
- Effort / risk: S / high (adoption)

### 4.2 Flow file and recording

- **B1 (recommended):** flow YAML is the source of truth for plain-language content, status and
  approval. The recording keeps a snapshot of the flow it was made from plus `flow_hash`. Specs
  regenerate from the recording alone.
- **B2:** the recording references the flow by id and codegen reads the YAML. Pros: no duplication.
  Cons: regenerating a spec after a hand edit silently changes what the spec claims to test.
- **B3:** one file holding both the text and the recorded locators. Cons: mixes what the user reviews
  with generated locators, and users edit the file.

### 4.3 State rules

- **C1 (recommended):** keep the four statuses and add an `approval` block
  (`content_hash`, `approved_at`, `via`, `user_said?`, `approved_risky_steps`). Approval is valid
  only while the hash of the flow's content (`persona`, `kind`, `preconditions`, steps with their
  `do` and `expect`) matches. A mismatch means `draft`, and Refraction says why. `stale` may be
  re-recorded without re-approval, because the content is unchanged.
- **C2:** follow the diagram exactly (`stale → draft` always). Simpler to explain, more friction.

### 4.4 Dialogs in approved risky steps

- **E1 (recommended):** include in slice 2. The recorder accepts a dialog only while the current step
  is approved and its risky action was approved; it records a `dialog` entry and codegen emits
  `page.once('dialog', d => d.accept())` before that action. All other dialogs are still dismissed.
- **E2:** defer to slice 3. Approved steps that sit behind a `confirm()` can't be recorded until then,
  and the demo app's own Delete flow stays untestable.

### 4.5 Login flows

- **F1 (recommended for now):** same lifecycle as any flow; the user approves the login flow once.
  Revisit in slice 4, where `init` can walk the user through it.
- **F2:** auto-approve login flows. Faster, but the user never saw what will be done with their
  credentials, which breaks "only the user approves".

## 5. Recommendation

**A1, B1, C1, E1, F1**, in this order of work:

1. `packages/core`: flow file model (schema with status, priority, description, preconditions,
   source, approval), content hash, lifecycle rules as pure functions (`canTransition`, `validity`),
   YAML load, save, list, delete.
2. `packages/browser`: `approvedSteps` per session (from the approval block), lifting the action and
   risky-HTTP checks for the current approved step only; recorded dialog accept in an approved step.
3. `packages/codegen`: emit the dialog handler; the recording gains `flow_hash`.
4. `packages/mcp`: `refraction_flow_save`, `_list`, `_get`, `_approve` (elicitation or two-step),
   `_delete`; `refraction_record_start` takes `flow_id` and refuses unapproved or edited flows;
   `refraction_record_finish` moves `approved → active` only if the replay passes;
   `refraction_run` defaults to active flows.
5. A destructive-app flow that needs an approved risky step proves end to end that approval lifts
   exactly one step and nothing else; the ledger shows one expected write and no other.

Decisions that should become ADRs when the plan is approved:

1. Approval is a stored content hash plus the way the user confirmed it (elicitation or chat), and
   an edit invalidates it (refines ADR-0008, ADR-0009).
2. Flow YAML is the source of truth; the recording keeps a snapshot and a hash (refines ADR-0005).
3. Dialogs are accepted only inside a user-approved risky step (refines ADR-0020).

## 6. Impact

- **`packages/core`:** new flow-file module; `FlowSchema` grows; `RecordingSchema` gains `flow_hash`
  and a `dialog` entry type.
- **`packages/browser`:** `Session` takes approved steps; `decideRequest` gets an option to allow
  risky HTTP for an approved step.
- **`packages/codegen`:** dialog line; no change to the file layout.
- **`packages/mcp`:** five new tools (about 12 in total), changed `record_start`, `record_finish`
  and `run`. **Breaking, internal:** `refraction_record_start` no longer takes an inline flow, so the
  e2e test, the README demo prompt and `examples/demo-project` change. M0 recordings have no flow
  file and are not migrated (re-record).
- **Docs:** ARCHITECTURE §2.1 (stale rule), §2.2 (tool table), §3.1 (flow example without `spec`,
  `approval` block); 2–3 ADRs; README.
- **Security:** this slice is the first that lets a risky action happen at all. The tests must prove
  an approval lifts only its own step, only for the content that was approved.
- **Docs for users:** the agent rule text ("never call `refraction_flow_approve` without the user's
  explicit confirmation") is part of the chat fallback; it moves into the tool description now and
  into `init` in slice 4.

## 7. Open questions

1. **Approval:** A1 (elicitation first, two-step chat fallback)? Or stricter (A4: elicitation
   required), or simpler (A2: chat only)?
2. **Stale re-record:** OK to re-record a `stale` flow without re-approval when its content hash
   still matches (a small departure from the ARCHITECTURE §2.1 diagram)?
3. **Dialogs:** include accepting a dialog inside an approved risky step in this slice (E1), so the
   demo app's Delete flow can be recorded?
4. **Login flows:** keep them under the normal approval for now (F1), accepting one extra approval
   in onboarding until `init` smooths it?
5. **Host testing:** the elicitation behavior can only be confirmed in real hosts. Can you test the
   manual step in Claude Code (and Cursor or Codex if you have them), once the tool exists? I'll
   build and test the server side against the SDK's own client, but not the host UIs.
6. **YAML comments:** is it enough that Refraction rewrites flow files without preserving
   hand-written comments, since edits are detected by hash? Preserving them costs more code.
7. **Housekeeping:** the working tree holds the M0 close-out, slice 1 and this analysis, all
   uncommitted. Commit them before slice 2 starts?

## 8. Discussion outcomes

Reviewed 2026-11-25. The user accepted the recommendation and every default: "as recommend".

1. **Approval (Q1):** A1. Elicitation first when the host declares the capability, otherwise the
   two-step chat fallback (token plus the user's reply). Both store the content hash, and an edit
   invalidates the approval.
2. **Stale re-record (Q2):** a `stale` flow can be re-recorded without re-approval while its content
   hash still matches (C1). This departs from the ARCHITECTURE §2.1 diagram; the doc is updated in
   the slice.
3. **Dialogs (Q3):** E1. A dialog is accepted only inside a user-approved risky step, recorded as a
   step, and replayed with `page.once('dialog', …)`. All other dialogs stay dismissed.
4. **Login flows (Q4):** F1. Normal approval for now; revisit in slice 4 with `init`.
5. **Host testing (Q5):** the user will test the elicitation prompt in real hosts once the tool
   exists. Server side is tested against the SDK's own client.
6. **YAML comments (Q6):** not preserved. Hand edits are detected by the content hash.
7. **Housekeeping (Q7):** commit the work so far before slice 2 starts.
