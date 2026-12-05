import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DestructiveApp, startDestructiveApp } from '@refraction/destructive-app/start';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EXPLORE_DIR, exploreTool, pruneExploreFiles } from '../src/explore';

const T = 120_000;

describe('refraction_explore', () => {
  let app: DestructiveApp;
  let dir: string;

  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-explore-tool-'));
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      `version: 1\nproject: t\nbase_url: ${app.url}\npersonas:\n  admin: {}\nexplore:\n  max_pages: 4\n`,
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it(
    'returns the compact map and writes the full data to latest.json and a stamped file',
    async () => {
      const r = (await exploreTool(dir, { max_pages: 3 })) as Record<string, unknown>;
      expect(r).toMatchObject({
        pages_visited: 3,
        stopped_because: 'max_pages',
        persona: '(not signed in)',
        full_data: `${EXPLORE_DIR}/latest.json`,
      });
      expect(r.next_step).toMatch(/refraction_flow_save/);
      const files = await readdir(join(dir, EXPLORE_DIR));
      expect(files).toContain('latest.json');
      expect(files.filter((f) => /^\d{8}-\d{6}-[0-9a-f]{4}\.json$/.test(f))).toHaveLength(1);
      const full = JSON.parse(await readFile(join(dir, EXPLORE_DIR, 'latest.json'), 'utf8'));
      expect(full.pages).toHaveLength(3);
    },
    T,
  );

  it(
    'can lower the page limit but not raise it above the config',
    async () => {
      const r = (await exploreTool(dir, { max_pages: 50 })) as Record<string, unknown>;
      expect(r.pages_visited).toBe(4);
      expect(r.notes).toEqual(['max_pages is capped at 4 by explore.max_pages in the config.']);
    },
    T,
  );

  it('refuses a persona that is not signed in yet, or not configured, before starting a browser', async () => {
    await expect(exploreTool(dir, { persona: 'admin' })).rejects.toThrow(
      /not signed in yet.*_login\.admin/,
    );
    await expect(exploreTool(dir, { persona: 'nobody' })).rejects.toThrow(
      /Unknown persona "nobody"/,
    );
    expect(existsSync(join(dir, EXPLORE_DIR))).toBe(false);
  });

  it('keeps the newest five crawls, latest.json, and anything else', async () => {
    const root = join(dir, EXPLORE_DIR);
    await mkdir(root, { recursive: true });
    const stamps = Array.from({ length: 7 }, (_, i) => `20261205-10000${i}-abc${i}.json`);
    for (const f of [...stamps, 'latest.json', 'my-notes.json'])
      await writeFile(join(root, f), '{}');
    const removed = await pruneExploreFiles(dir);
    expect(removed.sort()).toEqual(stamps.slice(0, 2));
    expect((await readdir(root)).sort()).toEqual(
      [...stamps.slice(2), 'latest.json', 'my-notes.json'].sort(),
    );
  });
});
