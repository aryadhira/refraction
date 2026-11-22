---
name: update-core-docs
description: Update the Refraction core docs (docs/PROJECT_PLAN.md, docs/ARCHITECTURE.md, docs/DECISIONS.md) after a change affects scope, architecture or decisions. Keeps their structure and revision history consistent. Use during close-out of non-trivial work or when the user changes the project direction.
---

# Update core docs

The core docs are the source of truth every fresh session reads. Keep them accurate, current
and structurally stable.

## Which doc

| Change                                                               | Doc                                         |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Goals, scope, features, roadmap/milestones, non-goals                | `docs/PROJECT_PLAN.md`                      |
| Components, data flow, protocols, data model, deployment, tech stack | `docs/ARCHITECTURE.md`                      |
| Any decision (tech, architecture, process)                           | `docs/DECISIONS.md` via the **`adr`** skill |

## Steps

1. Read the doc fully before editing.
2. Edit **in place** inside the existing section headings. Do not rename, reorder or delete the
   top-level sections; add sub-sections if needed.
3. Describe the **current** state. Remove statements that are no longer true (history lives in
   changelogs and ADRs, not in core docs).
4. Replace `TBD` markers when the item is decided; reference the ADR (`see ADR-NNNN`).
5. Append a row to the doc's "Revision history" table at the bottom:

   ```markdown
   | YYYY-MM-DD | {what changed} | {plan/changelog/ADR ref} |
   ```
6. Mention each updated doc in the changelog's "Docs / Infra" section.

## Rules

- `PROJECT_PLAN.md` section "Original idea" is the user's vision — never rewrite it; only the
  user can change it. Refine scope in the other sections instead.
- Prefer diagrams as Mermaid code blocks in `ARCHITECTURE.md`.
- Do not record undecided options as facts; keep them marked `TBD` with a pointer to the analysis.
