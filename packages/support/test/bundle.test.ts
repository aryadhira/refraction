import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIXTURE_SOURCE, PAGE_GUARD_SOURCE } from '../src';

const root = fileURLToPath(new URL('../../..', import.meta.url));

describe('the generated support source', () => {
  it('is up to date with src/page.ts, src/fixture.ts and the engine in core', async () => {
    const build = (await import(
      pathToFileURL(join(root, 'packages/support/scripts/build.mjs')).href
    )) as {
      buildSources: () => Promise<string>;
      GENERATED: string;
    };
    expect(await build.buildSources(), 'run `pnpm --filter @refraction/support build`').toBe(
      readFileSync(build.GENERATED, 'utf8'),
    );
  }, 60_000);

  it('the page guard is one self-contained browser script', () => {
    expect(PAGE_GUARD_SOURCE).toMatch(/^var __rf = /);
    expect(PAGE_GUARD_SOURCE).toContain('install');
    expect(PAGE_GUARD_SOURCE).not.toMatch(/\b(?:require|import)\s*[("'{]/);
    expect(PAGE_GUARD_SOURCE.toLowerCase()).not.toContain('zod');
    expect(PAGE_GUARD_SOURCE).not.toMatch(/node:|process\./);
  });

  it('the fixture imports only Playwright and three Node modules, and exports createTest', () => {
    const imports = [...FIXTURE_SOURCE.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]);
    expect(imports.sort()).toEqual([
      '@playwright/test',
      'node:child_process',
      'node:fs',
      'node:path',
    ]);
    expect(FIXTURE_SOURCE.toLowerCase()).not.toContain('zod');
    expect(FIXTURE_SOURCE).toMatch(/^export \{[^}]*createTest[^}]*\};$/m);
  });
});

describe('the engine files that are bundled into a user repo', () => {
  const files = ['actions', 'decision', 'describe', 'engine', 'hosts', 'network'];

  it.each(files)('guardrails/%s.ts imports only its siblings (no zod, no Node)', (name) => {
    const text = readFileSync(join(root, `packages/core/src/guardrails/${name}.ts`), 'utf8');
    const modules = [...text.matchAll(/^(?:import|export)\s[^;]*?from\s+'([^']+)'/gms)].map(
      (m) => m[1],
    );
    for (const m of modules)
      expect(m, `${name}.ts imports ${m}`).toMatch(
        /^\.\/(actions|decision|describe|hosts|network|resolve)$/,
      );
    // `resolve` pulls in the config schemas (zod), so it may only be a type import.
    expect(text).not.toMatch(/^import\s+(?!type\b)[^;]*from\s+'\.\/resolve'/ms);
  });
});
