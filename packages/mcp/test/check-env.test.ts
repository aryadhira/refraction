import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  approveFlow,
  type FlowFile,
  FlowSaveInputSchema,
  recordFinished,
  saveFlow,
  writeFlow,
} from '@refraction/core';
import { DEMO_ROOT } from '@refraction/demo-app/start';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkEnvTool, versionAtLeast } from '../src/check-env';

const MARKER = 'MARKER-PASSWORD-7f3a91';
const up = { probe: async () => true };
const down = { probe: async () => false };

const loginDraft = (persona = 'admin'): FlowFile =>
  saveFlow(
    undefined,
    FlowSaveInputSchema.parse({
      id: `_login.${persona}`,
      name: 'Admin logs in',
      persona,
      kind: 'login',
      steps: [{ id: 's1', do: 'Sign in' }],
    }),
  ).file;
const approved = (f: FlowFile) => approveFlow(f, { via: 'chat', user_said: 'yes' });

describe('refraction_check_env', () => {
  let dir: string;
  // Inside the demo app, so @playwright/test resolves like in a real project.
  beforeEach(async () => {
    dir = await mkdtemp(join(DEMO_ROOT, '.refraction-e2e-checkenv-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const config = async (extra = '', baseUrl = 'http://localhost:5173') => {
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      `version: 1\nproject: t\nbase_url: ${baseUrl}\npersonas:\n  admin: {}\n${extra}`,
    );
  };
  const ids = (r: Awaited<ReturnType<typeof checkEnvTool>>) => r.blockers.map((b) => b.id);

  it('without a config, says to run refraction_init and checks nothing else', async () => {
    const r = await checkEnvTool(dir, {}, up);
    expect(r).toMatchObject({
      ready: false,
      blockers: [{ id: 'config', fix: 'Call refraction_init.' }],
    });
    expect(r.checks).toHaveLength(1);
  });

  it('lists the blockers in the order a new user runs into them, each with its fix', async () => {
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '6' } }),
    );
    await writeFile(join(dir, 'pnpm-lock.yaml'), '');
    await config();
    const r = await checkEnvTool(dir, {}, down);
    expect(ids(r)).toEqual(['dev_server', 'credentials:admin', 'login_flow:admin']);
    expect(r.blockers[0]?.fix).toMatch(/`pnpm dev`.*does not start it/);
    expect(r.blockers[1]?.fix).toMatch(
      /REFRACTION_ADMIN_USERNAME and REFRACTION_ADMIN_PASSWORD.*Do not ask for the values/,
    );
    expect(r.blockers[2]?.fix).toMatch(/refraction_init/);
    expect(r.next_step).toMatch(/^Fix the first blocker: Start the dev server/);
    // The parts that are fine are reported as fine.
    expect(r.checks.filter((c) => c.ok).map((c) => c.id)).toEqual([
      'config',
      'host',
      'playwright_test',
      'browser_recording',
    ]);
  });

  it('a host that is not allowed is a blocker', async () => {
    await config('', 'https://shop.example.com');
    const r = await checkEnvTool(dir, {}, up);
    expect(ids(r)[0]).toBe('host');
    expect(r.blockers[0]?.fix).toMatch(/Only the user can allow another host/);
  });

  it('says only whether credentials are set, never their values', async () => {
    await config();
    await writeFile(
      join(dir, '.env.refraction'),
      `REFRACTION_ADMIN_USERNAME=admin@test.dev\nREFRACTION_ADMIN_PASSWORD=${MARKER}\n`,
    );
    await writeFlow(dir, recordFinished(approved(loginDraft()), true));
    const r = await checkEnvTool(dir, {}, up);
    expect(r.personas?.[0]).toMatchObject({
      name: 'admin',
      username_set: true,
      password_set: true,
      login_flow: 'active',
    });
    expect(r).toMatchObject({ ready: true, blockers: [] });
    expect(JSON.stringify(r)).not.toContain(MARKER);
    expect(JSON.stringify(r)).not.toContain('admin@test.dev');
  });

  it('an empty value is not set', async () => {
    await config();
    await writeFile(
      join(dir, '.env.refraction'),
      'REFRACTION_ADMIN_USERNAME=admin@test.dev\nREFRACTION_ADMIN_PASSWORD=\n',
    );
    const r = await checkEnvTool(dir, {}, up);
    expect(r.blockers.find((b) => b.id === 'credentials:admin')?.problem).toBe(
      'REFRACTION_ADMIN_PASSWORD not set',
    );
  });

  it('walks the login flow from draft to approved to active', async () => {
    await config();
    await writeFile(
      join(dir, '.env.refraction'),
      'REFRACTION_ADMIN_USERNAME=a\nREFRACTION_ADMIN_PASSWORD=b\n',
    );
    const fixFor = async () =>
      (await checkEnvTool(dir, {}, up)).blockers.find((b) => b.id === 'login_flow:admin')?.fix;
    await writeFlow(dir, loginDraft());
    expect(await fixFor()).toMatch(
      /Show the login flow.*refraction_flow_approve once they confirm/,
    );
    await writeFlow(dir, approved(loginDraft()));
    expect(await fixFor()).toMatch(/Record the login flow with refraction_record_start/);
    await writeFlow(dir, recordFinished(approved(loginDraft()), true));
    expect(await fixFor()).toBeUndefined();
  });

  it('reports what is useful to know without making it a blocker', async () => {
    await config('reset_command: npm run seed\n');
    const r = await checkEnvTool(dir, {}, up);
    expect(r.info).toMatchObject({ reset_command: 'set', latest_run: null });
  });

  it('refuses a persona that is not in the config', async () => {
    await config();
    await expect(checkEnvTool(dir, { persona: 'nobody' }, up)).rejects.toThrow(
      /Unknown persona "nobody"/,
    );
  });
});

describe('refraction_check_env outside a project that has Playwright', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-checkenv-'));
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      'version: 1\nproject: t\nbase_url: http://localhost:3000\npersonas:\n  admin: {}\n',
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('says how to install @playwright/test with the project’s package manager', async () => {
    await writeFile(join(dir, 'yarn.lock'), '');
    const r = await checkEnvTool(dir, {}, up);
    expect(r.blockers[0]).toMatchObject({
      id: 'playwright_test',
      fix: 'Install it (ask the user first): `yarn add -D @playwright/test`.',
    });
  });

  it('says when it is too old', async () => {
    await mkdir(join(dir, 'node_modules/@playwright/test'), { recursive: true });
    await writeFile(
      join(dir, 'node_modules/@playwright/test/package.json'),
      JSON.stringify({ name: '@playwright/test', version: '1.40.0' }),
    );
    const r = await checkEnvTool(dir, {}, up);
    expect(r.blockers[0]).toMatchObject({
      id: 'playwright_test',
      problem: '@playwright/test 1.40.0 is older than 1.48.0',
    });
    expect(r.blockers[0]?.fix).toContain('npm install --save-dev @playwright/test@latest');
  });
});

describe('versionAtLeast', () => {
  it.each([
    ['1.65.1', '1.48.0', true],
    ['1.48.0', '1.48.0', true],
    ['1.47.9', '1.48.0', false],
    ['2.0.0', '1.48.0', true],
    ['1.48.0-beta.1', '1.48.0', true],
  ])('%s >= %s is %s', (v, min, expected) => {
    expect(versionAtLeast(v, min)).toBe(expected);
  });
});
