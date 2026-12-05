import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GuardrailBlockedError, loadConfig, readFlow } from '@refraction/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { envNames, initTool } from '../src/init';

/** Pretend that exactly these URLs answer. */
const answering = (...urls: string[]) => ({ probe: async (u: string) => urls.includes(u) });

describe('refraction_init', () => {
  let dir: string;
  const read = (p: string) => readFile(join(dir, p), 'utf8');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-init-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const viteProject = async () => {
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        name: '@acme/shop',
        scripts: { dev: 'vite --port 4100' },
        devDependencies: { vite: '6' },
      }),
    );
    await writeFile(join(dir, 'pnpm-lock.yaml'), '');
  };

  it('sets up a fresh project on the dev server that answers', async () => {
    await viteProject();
    const r = await initTool(dir, {}, answering('http://localhost:4100'));
    expect(r).toMatchObject({
      status: 'ok',
      base_url: 'http://localhost:4100',
      dev_server_running: true,
      personas: ['user'],
      detected: { project: 'shop', framework: 'Vite', package_manager: 'pnpm' },
    });
    if (r.status !== 'ok') throw new Error('unreachable');
    expect(r.files.map((f) => [f.path, f.action])).toEqual([
      ['.refraction/config.yaml', 'created'],
      ['.gitignore', 'created'],
      ['.env.refraction', 'created'],
      ['.refraction/flows/_login.user.yaml', 'created'],
    ]);
    // The config is valid, commented, and what was detected.
    const config = await loadConfig(dir);
    expect(config).toMatchObject({
      project: 'shop',
      base_url: 'http://localhost:4100',
      personas: { user: {} },
    });
    expect(await read('.refraction/config.yaml')).toContain(
      '# reset_command: npm run db:seed:test',
    );
    // The ignore rules and an empty env file, readable only by the user.
    expect(await read('.gitignore')).toContain(
      '.env.refraction\n.refraction/.auth/\n.refraction/runs/',
    );
    const env = await read('.env.refraction');
    expect(env).toContain('REFRACTION_USER_USERNAME=\nREFRACTION_USER_PASSWORD=\n');
    expect(env).toMatch(/never paste them into a chat/);
    if (process.platform !== 'win32')
      expect(statSync(join(dir, '.env.refraction')).mode & 0o777).toBe(0o600);
    // A draft login flow, never an approved one.
    const login = await readFlow(dir, '_login.user');
    expect(login).toMatchObject({ kind: 'login', status: 'draft', persona: 'user' });
    expect(login?.approval).toBeUndefined();
    // Commands for this project's package manager; nothing was run.
    expect(r.next_steps.join('\n')).toContain('pnpm add -D @playwright/test');
    expect(r.next_steps.join('\n')).toContain('pnpm exec playwright install chromium');
    expect(r.next_steps.join('\n')).toMatch(/Do not ask them for the values/);
  });

  it('asks instead of guessing when several dev servers answer, and writes nothing', async () => {
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { dev: 'next dev -p 3100' }, dependencies: { next: '15' } }),
    );
    const r = await initTool(dir, {}, answering('http://localhost:3100', 'http://localhost:3000'));
    expect(r).toMatchObject({
      status: 'needs_input',
      candidates: ['http://localhost:3100', 'http://localhost:3000'],
    });
    expect(await readdir(dir)).toEqual(['package.json']);
  });

  it('uses the likely URL when nothing answers, and says how to start the dev server', async () => {
    await viteProject();
    const r = await initTool(dir, {}, answering());
    expect(r).toMatchObject({
      status: 'ok',
      base_url: 'http://localhost:4100',
      dev_server_running: false,
    });
    if (r.status !== 'ok') throw new Error('unreachable');
    expect(r.next_steps[0]).toMatch(/Start the dev server.*`pnpm dev`.*does not start it/);
  });

  it('refuses a base_url on a host that is not allowed, and writes nothing', async () => {
    await expect(
      initTool(dir, { base_url: 'https://shop.example.com' }, answering()),
    ).rejects.toThrow(GuardrailBlockedError);
    expect(await readdir(dir)).toEqual([]);
  });

  it('refuses a persona name that is not lower snake case', async () => {
    await expect(initTool(dir, { personas: [{ name: 'Admin' }] }, answering())).rejects.toThrow(
      /lower snake case/,
    );
  });

  it('works without a package.json when the user gives base_url', async () => {
    await writeFile(join(dir, 'manage.py'), '');
    const r = await initTool(
      dir,
      { base_url: 'http://localhost:8000', personas: [{ name: 'admin' }, { name: 'member' }] },
      answering(),
    );
    expect(r).toMatchObject({ status: 'ok', detected: { framework: 'unknown' } });
    if (r.status !== 'ok') throw new Error('unreachable');
    expect(r.next_steps.join('\n')).not.toContain('add -D');
    expect(envNames(await read('.env.refraction'))).toEqual(
      new Set([
        'REFRACTION_ADMIN_USERNAME',
        'REFRACTION_ADMIN_PASSWORD',
        'REFRACTION_MEMBER_USERNAME',
        'REFRACTION_MEMBER_PASSWORD',
      ]),
    );
    expect(await readFlow(dir, '_login.member')).toBeDefined();
  });

  it('a second run changes nothing at all', async () => {
    await viteProject();
    await initTool(dir, {}, answering('http://localhost:4100'));
    const names = [
      '.refraction/config.yaml',
      '.gitignore',
      '.env.refraction',
      '.refraction/flows/_login.user.yaml',
    ];
    const before = await Promise.all(names.map(read));
    const r = await initTool(dir, {}, answering('http://localhost:4100'));
    if (r.status !== 'ok') throw new Error('unreachable');
    expect(r.files.map((f) => f.action)).toEqual(['exists', 'unchanged', 'exists', 'exists']);
    expect(await Promise.all(names.map(read))).toEqual(before);
  });

  it('leaves what the user wrote alone: their config, ignore file and filled-in credentials', async () => {
    await viteProject();
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      'version: 1\nproject: mine\nbase_url: http://localhost:4100\npersonas:\n  admin: {}\n  member: {}\n',
    );
    await writeFile(join(dir, '.gitignore'), 'node_modules\n/.env.refraction\n');
    await writeFile(
      join(dir, '.env.refraction'),
      'REFRACTION_ADMIN_USERNAME=me@test.dev\nREFRACTION_ADMIN_PASSWORD=s3cret-value\n',
    );
    const r = await initTool(
      dir,
      { personas: [{ name: 'other' }] },
      answering('http://localhost:4100'),
    );
    if (r.status !== 'ok') throw new Error('unreachable');
    expect(r.notes?.[0]).toMatch(/already exists and is left as is/);
    expect(r.personas).toEqual(['admin', 'member']);
    expect(await read('.refraction/config.yaml')).toContain('project: mine');
    const gitignore = await read('.gitignore');
    expect(gitignore.startsWith('node_modules\n/.env.refraction\n')).toBe(true);
    expect(gitignore.match(/\.env\.refraction/g)).toHaveLength(1); // "/.env.refraction" already counts
    const env = await read('.env.refraction');
    expect(
      env.startsWith(
        'REFRACTION_ADMIN_USERNAME=me@test.dev\nREFRACTION_ADMIN_PASSWORD=s3cret-value\n',
      ),
    ).toBe(true);
    expect(env).toContain('REFRACTION_MEMBER_USERNAME=\nREFRACTION_MEMBER_PASSWORD=\n');
    // The tool result never carries a value from the env file.
    expect(JSON.stringify(r)).not.toContain('s3cret-value');
  });

  it.skipIf(process.platform === 'win32')(
    'makes .env.refraction ignored by git before it exists',
    async () => {
      execFileSync('git', ['init', '-q'], { cwd: dir });
      await viteProject();
      await initTool(dir, {}, answering('http://localhost:4100'));
      execFileSync('git', ['check-ignore', '-q', '.env.refraction'], { cwd: dir }); // throws if not ignored
      const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
        cwd: dir,
        encoding: 'utf8',
      });
      expect(status).not.toContain('.env.refraction');
      expect(status).toContain('.refraction/config.yaml');
    },
  );

  describe('the agent rule', () => {
    it('is not written unless asked', async () => {
      await writeFile(join(dir, 'CLAUDE.md'), '# Mine\n');
      await initTool(dir, { base_url: 'http://localhost:3000' }, answering());
      expect(await read('CLAUDE.md')).toBe('# Mine\n');
    });

    it('goes into the one rule file that exists, after what is there', async () => {
      await writeFile(join(dir, 'CLAUDE.md'), '# Mine\n');
      const r = await initTool(
        dir,
        { base_url: 'http://localhost:3000', add_agent_rule: true },
        answering(),
      );
      if (r.status !== 'ok') throw new Error('unreachable');
      expect(r.files.at(-1)).toEqual({ path: 'CLAUDE.md', action: 'appended' });
      const text = await read('CLAUDE.md');
      expect(text.startsWith('# Mine\n')).toBe(true);
      expect(text).toContain('<!-- refraction:start v1 -->');
      const again = await initTool(dir, { add_agent_rule: true }, answering());
      if (again.status !== 'ok') throw new Error('unreachable');
      expect(again.files.at(-1)).toEqual({ path: 'CLAUDE.md', action: 'unchanged' });
    });

    it('asks which file when there is none or several, and writes none', async () => {
      const none = await initTool(
        dir,
        { base_url: 'http://localhost:3000', add_agent_rule: true },
        answering(),
      );
      if (none.status !== 'ok') throw new Error('unreachable');
      expect(none.files.at(-1)?.note).toMatch(/Ask the user which one/);
      expect(existsSync(join(dir, 'CLAUDE.md'))).toBe(false);
      await writeFile(join(dir, 'CLAUDE.md'), 'a');
      await writeFile(join(dir, 'AGENTS.md'), 'b');
      const several = await initTool(dir, { add_agent_rule: true }, answering());
      if (several.status !== 'ok') throw new Error('unreachable');
      expect(several.files.at(-1)?.note).toMatch(/Several rule files exist/);
      expect(await read('CLAUDE.md')).toBe('a');
    });

    it('creates the Cursor rule file with its frontmatter when Cursor is named', async () => {
      await initTool(
        dir,
        { base_url: 'http://localhost:3000', add_agent_rule: true, agent_rule_target: 'cursor' },
        answering(),
      );
      const text = await read('.cursor/rules/refraction.mdc');
      expect(text).toMatch(/^---\ndescription: .+\nalwaysApply: true\n---/);
    });

    it('refuses to touch a file whose block looks broken', async () => {
      await writeFile(join(dir, 'AGENTS.md'), 'x\n<!-- refraction:start v1 -->\nhalf\n');
      const r = await initTool(
        dir,
        { base_url: 'http://localhost:3000', add_agent_rule: true, agent_rule_target: 'AGENTS.md' },
        answering(),
      );
      if (r.status !== 'ok') throw new Error('unreachable');
      expect(r.files.at(-1)?.note).toMatch(/looks broken/);
      expect(await read('AGENTS.md')).toBe('x\n<!-- refraction:start v1 -->\nhalf\n');
    });
  });
});
