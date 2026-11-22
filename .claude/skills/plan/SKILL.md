---
name: plan
description: Write an Refraction execution plan in docs/plans/ (Phase 2 of the non-trivial workflow) from a reviewed analysis, then pause for user approval. Also used to mark a plan Approved/Done or record deviations.
---

# Plan

Produces `docs/plans/{NNNNN}-{YYYY-MM-DD}-{slug}.md` and then **stops for user approval**.

## Preconditions

- A related analysis exists with status `Reviewed` (or the user explicitly waived analysis).

## Steps

1. Get the path:

   ```bash
   .claude/scripts/new-doc-path.sh plans "<short summary>"
   ```
2. Write the plan using the template. Steps must be concrete enough that another agent could
   execute them without the conversation.
3. Reply with the path and a short summary of the steps, risks and test strategy. Then **STOP** —
   do not implement until the user explicitly approves.
4. On approval: set `Status: Approved` and the `Approved` date.
5. During implementation: tick checkboxes as steps finish; record any change of approach under
   "Deviations" (and tell the user before deviating materially).
6. After close-out: set `Status: Done` and link the changelog.

## Template

```markdown
# Plan {NNNNN}: {Title}

- **Date:** YYYY-MM-DD
- **Status:** Draft | Approved | In progress | Done | Abandoned
- **Approved:** YYYY-MM-DD (or "—")
- **Based on:** analysis {NNNNN}
- **Changelog:** {NNNNN} (filled when done)

## 1. Goal

What "done" means, in 1–3 sentences.

## 2. Scope

- **In:** ...
- **Out:** ...

## 3. Steps

- [ ] 1. {step} — files/components: ...
- [ ] 2. ...

## 4. Verification

- Build / lint / typecheck commands to run per component.
- Unit tests to add (what behavior each covers).
- Manual checks, if any.

## 5. Docs impact

- Core docs to update: PROJECT_PLAN / ARCHITECTURE / DECISIONS (or "none")
- New ADRs expected: ...

## 6. Risks & rollback

Known risks and how to undo the change.

## 7. Deviations

_Filled during implementation._ What changed vs this plan and why.
```

## Rules

- No code is written while status is `Draft`.
- Keep steps small and ordered; each should end in a buildable state where possible.
