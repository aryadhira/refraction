import { describe, expect, it } from 'vitest';
import { applyRuleBlock, RULE_BODY, RULE_TARGET_PATHS, ruleBlock } from '../src';

const ok = (r: ReturnType<typeof applyRuleBlock>) => {
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe('the rule text', () => {
  it('names the tools and the safety rules, and stays short', () => {
    for (const s of [
      'refraction_run',
      'next_step',
      'refraction_flow_approve',
      '.env.refraction',
      'refraction_flow_save',
    ]) {
      expect(RULE_BODY).toContain(s);
    }
    // It is read in every session: keep it small (about 200 tokens).
    expect(RULE_BODY.length).toBeLessThan(1000);
  });

  it('has a versioned start marker and an end marker', () => {
    expect(ruleBlock()).toMatch(
      /^<!-- refraction:start v1 -->\n## Refraction[\s\S]*\n<!-- refraction:end -->$/,
    );
  });

  it('points Cursor at an .mdc file', () => {
    expect(RULE_TARGET_PATHS.cursor).toBe('.cursor/rules/refraction.mdc');
  });
});

describe('applyRuleBlock', () => {
  it('creates a new file, with frontmatter for Cursor only', () => {
    const claude = ok(applyRuleBlock(undefined, 'CLAUDE.md'));
    expect(claude).toMatchObject({ action: 'created' });
    expect(claude.content).toBe(`${ruleBlock()}\n`);
    const cursor = ok(applyRuleBlock(undefined, 'cursor'));
    expect(cursor.content).toMatch(
      /^---\ndescription: .+\nalwaysApply: true\n---\n\n<!-- refraction:start v1 -->/,
    );
  });

  it.each([
    ['ending with a newline', '# My project\n\nUse pnpm.\n'],
    ['without a final newline', '# My project\n\nUse pnpm.'],
    ['empty', ''],
  ])('appends to a file %s and leaves its content exactly as it was', (_n, original) => {
    const r = ok(applyRuleBlock(original, 'CLAUDE.md'));
    expect(r.action).toBe('appended');
    expect(r.content.startsWith(original)).toBe(true);
    expect(r.content.endsWith(`${ruleBlock()}\n`)).toBe(true);
  });

  it('is idempotent: a second run changes nothing', () => {
    const once = ok(applyRuleBlock('# Notes\n', 'AGENTS.md')).content;
    const twice = ok(applyRuleBlock(once, 'AGENTS.md'));
    expect(twice).toMatchObject({ action: 'unchanged', content: once });
  });

  it('replaces an older block in place and keeps everything around it byte for byte', () => {
    const before = '# Project\n\nKeep this.\n\n';
    const after = '\n\n## Later section\nAlso keep this.\n';
    const old = '<!-- refraction:start v0 -->\nold rule text\n<!-- refraction:end -->';
    const r = ok(applyRuleBlock(`${before}${old}${after}`, 'CLAUDE.md'));
    expect(r.action).toBe('updated');
    expect(r.content).toBe(`${before}${ruleBlock()}${after}`);
  });

  it('follows CRLF line endings and does not touch the CRLF text around the block', () => {
    const original = '# Project\r\nWindows file.\r\n';
    const r = ok(applyRuleBlock(original, 'CLAUDE.md'));
    expect(r.content.startsWith(original)).toBe(true);
    const added = r.content.slice(original.length);
    expect(added).toContain('\r\n');
    expect(added.replace(/\r\n/g, '')).not.toContain('\n');
    expect(ok(applyRuleBlock(r.content, 'CLAUDE.md')).action).toBe('unchanged');
  });

  it.each([
    ['a start marker without an end', 'x\n<!-- refraction:start v1 -->\nhalf'],
    ['an end marker without a start', 'x\n<!-- refraction:end -->\n'],
    ['two blocks', `${ruleBlock()}\n\n${ruleBlock()}\n`],
    ['the end before the start', '<!-- refraction:end -->\n<!-- refraction:start v1 -->\n'],
  ])('refuses %s and changes nothing', (_n, content) => {
    const r = applyRuleBlock(content, 'CLAUDE.md');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/looks broken.*Nothing was changed/);
  });
});
