---
name: adr
description: Record an Architecture Decision Record in docs/DECISIONS.md (ordered, append-only). Use whenever a technology, architecture, protocol, data-model or process decision is made or an earlier decision is superseded.
---

# ADR

Appends a new entry to `docs/DECISIONS.md`. The file is an **ordered, append-only** log.

## Steps

1. Read `docs/DECISIONS.md`; find the highest `ADR-NNNN` number. Next = highest + 1
   (4 digits, starting `ADR-0001`).
2. Append the entry at the **end** of the "Log" section using the template.
3. Add a row to the "Index" table at the top of the file.
4. If it supersedes an older ADR, change only the old ADR's `Status` line to
   `Superseded by ADR-NNNN` (and its index row) — never edit its body.
5. Only record decisions the user agreed to. Proposals awaiting a decision stay in the analysis.

## Template

```markdown
### ADR-NNNN: {Title}

- **Date:** YYYY-MM-DD
- **Status:** Accepted | Superseded by ADR-NNNN | Deprecated
- **Source:** analysis {NNNNN} / plan {NNNNN} / discussion

**Context**
Why a decision was needed; forces and constraints.

**Decision**
What we decided, stated plainly.

**Alternatives considered**

1. {alternative} — why rejected
2. ...

**Consequences**
Positive, negative, and follow-up work this implies.
```

## Index row format

```markdown
| ADR-NNNN | {Title} | Accepted | YYYY-MM-DD |
```
