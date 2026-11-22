# CLAUDE.md — Refraction Agent Workflow

Refraction is a **local MCP server that tests apps through their UI like a QA engineer**, for people
who build apps with coding agents and have no QA. It has three parts: the **MCP server** and its
packages (guarded browser, recorder, codegen, runner), the **API** (Hono), and the **portal**
(Vite + React). This file defines how any agent working on this repository must operate.

---

## 1. Session start (mandatory, every fresh session)

Before doing anything else, read the source-of-truth core docs:

1. `docs/PROJECT_PLAN.md`: goals, purpose, original idea, scope, milestones
2. `docs/ARCHITECTURE.md`: components, MCP tools, guardrails, formats, data model, tech stack
3. `docs/DECISIONS.md`: ADR log; decisions here are binding until superseded

Then skim the latest few entries of `docs/plans/`, `docs/analysis/` and `docs/changelogs/`
(highest sequence numbers) to learn what is in flight.

If a request conflicts with the core docs, say so and ask. Do not silently diverge.

---

## 2. Classify the request

**Trivial**: just do it, no analysis or plan files:

- Typo or wording fixes, formatting, renames confined to one place
- Answering questions about the code or docs
- One-line or obviously-scoped fixes with no design impact
- Running commands the user asked for

**Non-trivial**: follow the full workflow in §3:

- New features, packages, MCP tools, or API endpoints
- Changes to architecture, the flow schema, the config format, guardrails, the data model or the
  sync protocol
- Bug investigations whose cause is not obvious
- Dependency or tech-stack choices
- Anything touching multiple components (MCP/packages ↔ API ↔ web)
- Anything that would require an ADR or a core-doc update

When unsure, treat it as non-trivial and say so in one line.

---

## 3. Non-trivial workflow (with mandatory pauses)

### Phase 1: Analysis → ⏸ PAUSE

- Investigate (code, docs, research) and write the result with the **`analysis`** skill
  → `docs/analysis/{NNNNN}-{YYYY-MM-DD}-{slug}.md`.
- Present a short summary plus open questions to the user.
- **STOP. Do not write a plan or code.** Wait for the user's review and brainstorm.
- Fold brainstorm outcomes back into the analysis doc (section "Discussion outcomes").

### Phase 2: Plan → ⏸ PAUSE

- Once the user agrees with the analysis, write the plan with the **`plan`** skill
  → `docs/plans/{NNNNN}-{YYYY-MM-DD}-{slug}.md`, status `Draft`.
- **STOP. Do not implement.** Wait for explicit approval ("approved", "go", "lgtm", …).
- On approval, set the plan status to `Approved`.

### Phase 3: Implementation

- Execute the approved plan step by step. If reality forces a deviation, stop and tell the user,
  and record the deviation in the plan's "Deviations" section.

### Phase 4: Close-out (all required)

1. **Verify:** the code builds with no errors. Run build, lint, typecheck and format checks for
   every touched package or app.
2. **Test:** write unit tests for new or changed behavior and run the full relevant suite.
   Report real results; never claim a pass you did not observe. Guardrail changes must be covered
   by tests against the destructive-action test app.
3. **Core docs:** if the change affects architecture, scope or decisions, use the
   **`update-core-docs`** skill (and the **`adr`** skill for any new decision).
4. **Changelog:** write one with the **`changelog`** skill
   → `docs/changelogs/{NNNNN}-{YYYY-MM-DD}-{slug}.md`.
5. Set the plan status to `Done`, then give the user a short summary.

---

## 4. Documentation rules

- **All** analysis, plan, changelog, ADR and core-doc updates go through their skills
  (`.claude/skills/*`) so the format stays consistent. Never hand-roll these files.
- File names: `{5-digit sequence, starting 00001}-{YYYY-MM-DD}-{kebab-case-summary}.md`.
  Sequence numbers are **per folder**. Get the next path from:
  `.claude/scripts/new-doc-path.sh <analysis|plans|changelogs> "<summary>"` (run it with bash;
  on Windows use Git Bash).
- Docs cross-reference each other by sequence number (e.g. plan `00003` ← analysis `00002`).
- Existing analysis, plan and changelog files are history: append or amend status, never delete.
- Dates are absolute (`YYYY-MM-DD`), never "today" or "yesterday".

## 5. Product invariants (check every change against these)

These come from accepted ADRs. Changing one needs a new ADR.

- **No LLM calls inside Refraction in v1.** The host coding agent does the reasoning (ADR-0004).
- **The AI never writes test code.** Specs are generated deterministically from recordings (ADR-0005).
- **No LLM on the run path.** Runs are `playwright test` plus deterministic classification.
- **Guardrails are enforced in code, never only in prompts**, and only the user can loosen them
  via config (ADR-0009).
- **Local only:** nothing in the cloud connects to the user's app (ADR-0006).
- **Credentials, storage states and source code never leave the user's machine.** Evidence upload
  is opt-in (ADR-0007, ADR-0010).
- **The user's repo is the source of truth** for flows and specs; the portal only mirrors them.
- **Healing never changes expectations**; changing one sends the flow back to `draft`.

## 6. Skills index

| Skill              | Use it when                                                                    |
| ------------------ | ------------------------------------------------------------------------------ |
| `analysis`         | Phase 1 of any non-trivial request (investigation, bug, improvement, research) |
| `plan`             | Phase 2, after the analysis is reviewed                                        |
| `changelog`        | Phase 4, after implementation is verified and tested                           |
| `adr`              | Any architectural, technology or process decision is made                      |
| `update-core-docs` | A change affects `PROJECT_PLAN.md`, `ARCHITECTURE.md` or `DECISIONS.md`        |

## 7. Repository layout

```
CLAUDE.md                 ← this workflow
docs/
  PROJECT_PLAN.md         ← core doc: goals, purpose, original idea, scope, milestones
  ARCHITECTURE.md         ← core doc: components, formats, data model, tech stack
  DECISIONS.md            ← core doc: ADR log (ordered)
  analysis/               ← analysis results
  plans/                  ← execution plans
  changelogs/             ← what actually changed
  assets/                 ← images and diagrams referenced by docs
.claude/
  skills/                 ← doc skills (analysis, plan, changelog, adr, update-core-docs)
  scripts/                ← helper scripts used by the skills
packages/                 ← core, browser, codegen, runner, sync, mcp  (from M0)
apps/                     ← api (Hono), web (Vite + React)            (from M3)
examples/demo-app/        ← sample app for testing Refraction itself  (from M0)
```
