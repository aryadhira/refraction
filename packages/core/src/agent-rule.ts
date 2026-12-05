/**
 * The agent rule: a short block Refraction keeps in the file the user's coding agent reads every
 * session (ADR-0006, ADR-0028). It is the reason flows are re-run after every feature. Refraction
 * only ever writes between its own markers, and refuses when the markers look broken.
 */

export const RULE_VERSION = 1;

export type RuleTarget = 'CLAUDE.md' | 'AGENTS.md' | 'cursor';

export const RULE_TARGET_PATHS: Record<RuleTarget, string> = {
  'CLAUDE.md': 'CLAUDE.md',
  'AGENTS.md': 'AGENTS.md',
  cursor: '.cursor/rules/refraction.mdc',
};

export const RULE_BODY = `## Refraction (UI tests)

- After you implement or change a user-facing feature, run \`refraction_run\` for the affected flows (all active flows if unsure) before you tell the user you are done.
- Follow each flow's \`next_step\`: \`bug\` → fix the app and run again; \`outdated\` → record the flow again; \`env\` → tell the user; \`guardrail_blocked\` → ask the user. Never change a flow's expectations to make it pass without asking.
- Never call \`refraction_flow_approve\` without the user's explicit confirmation. Never ask for or type passwords: the user fills in \`.env.refraction\`.
- When you add a user-facing feature, propose a flow for it with \`refraction_flow_save\` and show it to the user.`;

const START = /<!-- refraction:start v(\d+) -->/g;
const END = /<!-- refraction:end -->/g;
const startMarker = (v: number) => `<!-- refraction:start v${v} -->`;
const END_MARKER = '<!-- refraction:end -->';

/** New Cursor rule files need frontmatter, or Cursor ignores them. */
const CURSOR_FRONTMATTER = `---
description: Refraction UI tests - run the affected flows after changing a feature; rules for approvals and credentials
alwaysApply: true
---
`;

export type RuleResult =
  | { ok: true; content: string; action: 'created' | 'appended' | 'updated' | 'unchanged' }
  | { ok: false; error: string };

export function ruleBlock(eol = '\n'): string {
  return [startMarker(RULE_VERSION), RULE_BODY, END_MARKER].join('\n').replace(/\n/g, eol);
}

/**
 * Put the current rule into a file's content. `existing` is undefined for a file that doesn't exist.
 * Nothing outside the markers is changed; line endings follow the file.
 */
export function applyRuleBlock(existing: string | undefined, target: RuleTarget): RuleResult {
  if (existing === undefined) {
    const head = target === 'cursor' ? `${CURSOR_FRONTMATTER}\n` : '';
    return { ok: true, content: `${head}${ruleBlock()}\n`, action: 'created' };
  }
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const starts = [...existing.matchAll(START)];
  const ends = [...existing.matchAll(END)];
  const block = ruleBlock(eol);

  if (starts.length === 0 && ends.length === 0) {
    const sep = existing.length === 0 ? '' : existing.endsWith(eol) ? eol : `${eol}${eol}`;
    return { ok: true, content: `${existing}${sep}${block}${eol}`, action: 'appended' };
  }

  const start = starts[0];
  const end = ends[0];
  if (
    starts.length !== 1 ||
    ends.length !== 1 ||
    start?.index === undefined ||
    end?.index === undefined ||
    end.index < start.index
  ) {
    return {
      ok: false,
      error: `The Refraction block in ${RULE_TARGET_PATHS[target]} looks broken (${starts.length} start and ${ends.length} end markers). Nothing was changed; fix or remove it by hand.`,
    };
  }
  const before = existing.slice(0, start.index);
  const after = existing.slice(end.index + END_MARKER.length);
  const content = `${before}${block}${after}`;
  return { ok: true, content, action: content === existing ? 'unchanged' : 'updated' };
}
