---
name: changelog
description: Write an Refraction changelog in docs/changelogs/ after an implementation has been verified (build + tests). Records what actually changed as an ordered list. Use at the end of every non-trivial implementation.
---

# Changelog

Produces `docs/changelogs/{NNNNN}-{YYYY-MM-DD}-{slug}.md`.

## Preconditions

- Build/lint passed and unit tests were run. Record the real results — failures included.

## Steps

1. Collect what changed: `git status`, `git diff --stat`, and the plan's checked steps.
2. Get the path:

   ```bash
   .claude/scripts/new-doc-path.sh changelogs "<short summary>"
   ```
3. Write the file with the template. Changes are an **ordered list**, grouped by component.
4. Link it back from the plan (`Changelog: {NNNNN}`) and set the plan to `Done`.

## Template

```markdown
# Changelog {NNNNN}: {Title}

- **Date:** YYYY-MM-DD
- **Plan:** {NNNNN} (or "none — trivial/hotfix")
- **Analysis:** {NNNNN} (or "none")
- **Type:** feature | fix | refactor | docs | chore | breaking

## Summary

One or two sentences on what this delivers.

## Changes

### MCP & packages (`packages/*`)

1. ...
### API (`apps/api`)

1. ...
### Web (`apps/web`)

1. ...
### Docs / Infra

1. ...

## Verification

1. Build: `<command>` — pass/fail
2. Lint/typecheck: `<command>` — pass/fail
3. Tests: `<command>` — N passed, M failed (list new tests)

## Breaking changes / migration

"None", or steps to migrate (DB migrations, config keys, API changes).

## Follow-ups

Known gaps or next steps (or "None").
```

## Rules

- Omit a component heading only if nothing changed there.
- Describe behavior, not just file names. Mention new config keys, env vars, endpoints, tables.
- Never mark verification as passed unless you saw it pass.
