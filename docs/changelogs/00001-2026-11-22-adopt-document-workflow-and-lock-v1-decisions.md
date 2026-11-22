# Changelog 00001: Adopt document workflow and lock v1 decisions

- **Date:** 2026-11-22
- **Plan:** none (setup requested directly by the user)
- **Analysis:** 00001
- **Type:** docs

## Summary

The repo now has the document-driven agent workflow adopted from the odysseus project, and the v1
specification is split into the three core docs, with the agreed decisions recorded as
ADR-0001 … ADR-0012. No code yet.

## Changes

### Docs / Infra

1. Added `CLAUDE.md`: session-start reading, trivial vs non-trivial classification, the
   analysis → plan → implementation → close-out workflow with pauses, documentation rules,
   Refraction's product invariants, the skills index and the repo layout.
2. Added `.claude/skills/` (`analysis`, `plan`, `changelog`, `adr`, `update-core-docs`), adapted
   from odysseus: renamed to Refraction, and the components are now MCP & packages / API / Web.
3. Added `.claude/scripts/new-doc-path.sh` (next sequential doc path per folder).
4. Split the root `PROJECT_PLAN.md` into:
   - `docs/PROJECT_PLAN.md`: purpose, original idea (the user's initial vision and v1
     refinements), goals, non-goals, feature scope, monetization, milestones, metrics, risks, open
     questions
   - `docs/ARCHITECTURE.md`: overview (Mermaid), domain concepts and flow lifecycle, MCP tools,
     guardrails, recorder and codegen, runner and classification, API, portal, file formats, portal
     data model, security, deployment, tech stack, repo layout
   - `docs/DECISIONS.md`: ADR-0001 … ADR-0012
5. Moved `IDEA_VALIDATION.md` to `docs/analysis/00001-2026-11-22-idea-validation-and-v1-direction.md`,
   with an analysis header and a "Discussion outcomes" section linking each outcome to its ADR.
6. Created `docs/plans/`, `docs/changelogs/` and `docs/assets/`.
7. Added `.gitignore` (Node, Playwright, secrets, Refraction local runs and auth,
   `.claude/settings.local.json`), `.editorconfig`, and `.gitattributes` (LF line endings).

## Verification

1. Build: N/A (docs only)
2. Lint/typecheck: N/A
3. Tests: N/A. `new-doc-path.sh` was run and returned the expected path for this changelog.

## Breaking changes / migration

The root `PROJECT_PLAN.md` and `IDEA_VALIDATION.md` no longer exist. Their content is in `docs/`.

## Follow-ups

1. M0: write the analysis for the monorepo scaffold and the record → codegen → replay spike
   (including the lint, format and test tooling choice).
