---
name: analysis
description: Write an Refraction analysis document in docs/analysis/ (Phase 1 of the non-trivial workflow) for a feature, bug, improvement, research question or tech choice, then pause for user review. Use before any plan or implementation of non-trivial work.
---

# Analysis

Produces `docs/analysis/{NNNNN}-{YYYY-MM-DD}-{slug}.md` and then **stops for user review**.

## Steps

1. Make sure the core docs (`docs/PROJECT_PLAN.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`)
   have been read this session.
2. Investigate: relevant code, existing analyses/plans/ADRs, external research if needed.
3. Get the path:

   ```bash
   .claude/scripts/new-doc-path.sh analysis "<short summary>"
   ```
4. Write the file using the template below. Fill every section; write `N/A` rather than deleting one.
5. Reply to the user with: the file path, a 3–6 bullet summary, your recommendation, and the
   open questions. Then **STOP** — do not create a plan or write code in the same turn.
6. After the brainstorm, update the same file: fill "Discussion outcomes", set status to
   `Reviewed`. Only then may the `plan` skill be used.

## Template

```markdown
# Analysis {NNNNN}: {Title}

- **Date:** YYYY-MM-DD
- **Status:** Draft | Reviewed | Superseded by {NNNNN}
- **Type:** feature | bug | improvement | research | tech-decision
- **Related:** ADR-XXXX, plan {NNNNN}, analysis {NNNNN} (or "none")

## 1. Context

What prompted this, and the problem in 2–5 sentences.

## 2. Current state

What exists today (code, docs, behavior). For bugs: reproduction steps, observed vs expected.

## 3. Findings

Facts discovered, with file references (`path:line`) or sources (links).

## 4. Options

### Option A — {name}

- Description
- Pros
- Cons
- Effort / risk: S | M | L

### Option B — {name}

...

## 5. Recommendation

The chosen option and why. Note any decision that should become an ADR.

## 6. Impact

Components affected (mcp + packages / api / web / infra / docs), migrations, security, performance.

## 7. Open questions

Numbered list of things the user must decide or clarify.

## 8. Discussion outcomes

_Filled after review with the user._ Decisions made, changes to the recommendation.
```

## Rules

- Facts and opinions are separated: findings are verifiable, recommendation is opinion.
- Keep it decision-oriented; no implementation steps here (that is the plan's job).
- One analysis per topic. If a topic is revisited, write a new one and mark the old as
  `Superseded by {NNNNN}`.
