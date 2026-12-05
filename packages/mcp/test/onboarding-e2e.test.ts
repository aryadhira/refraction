/**
 * Plan 00006 step 7: onboarding through the built MCP server over stdio, on the demo app (which has a
 * real login). A fresh project goes from refraction_init to `ready: true`, and the password never
 * appears in anything Refraction returns.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { findRef } from '@refraction/browser';
import { DEMO_ROOT, startDemoApp } from '@refraction/demo-app/start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SERVER = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));
// Inside the demo app so that `@playwright/test` resolves from its node_modules, like a real project.
const PROJECT = join(DEMO_ROOT, '.refraction-e2e-onboarding');
const PORT = 5193;
const PASSWORD = 'admin-pass-123';
const T = 180_000;

describe('onboarding, end to end', () => {
  let demo: Awaited<ReturnType<typeof startDemoApp>> | undefined;
  let outputs = '';

  async function connect() {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => e[1] !== undefined && !e[0].startsWith('REFRACTION_'),
      ),
    );
    const client = new Client(
      { name: 'refraction-onboarding-e2e', version: '0.0.0' },
      { capabilities: {} },
    );
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        cwd: PROJECT,
        env: {
          ...env,
          REFRACTION_HEADLESS: '1',
          REFRACTION_PROJECT_DIR: PROJECT,
          REFRACTION_TIMEOUT_MS: '3000',
        },
        stderr: 'pipe',
      }),
    );
    async function call(name: string, args: Record<string, unknown> = {}) {
      const res = await client.callTool({ name, arguments: args });
      const texts = (res.content as { type: string; text: string }[]).map((c) => c.text);
      outputs += `${texts.join('\n')}\n`; // everything Refraction says, to search for the password
      if (res.isError) throw new Error(`${name} failed: ${texts.join('\n')}`);
      return {
        // biome-ignore lint/suspicious/noExplicitAny: tool results are untyped JSON in these tests
        data: JSON.parse(texts[0] ?? '{}') as Record<string, any>,
        snapshot: (texts[1] ?? '').replace(/^Snapshot:\n/, ''),
      };
    }
    return { call, close: () => client.close() };
  }

  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('Build first: pnpm --filter refraction-mcp build');
    demo = await startDemoApp(PORT);
    await rm(PROJECT, { recursive: true, force: true });
    await mkdir(PROJECT, { recursive: true });
    await writeFile(
      join(PROJECT, 'package.json'),
      JSON.stringify({
        name: 'demo-shop',
        private: true,
        type: 'module',
        scripts: { dev: `vite --port ${PORT}` },
        devDependencies: { vite: '8', '@playwright/test': '1.65.1' },
      }),
    );
  }, T);
  afterAll(async () => {
    await demo?.close();
  });

  it(
    'goes from nothing to a checked login, without the password ever coming back',
    async () => {
      const t = await connect();

      // 1. init detects the dev server from the dev script and writes the project files.
      const init = await t.call('refraction_init', {
        personas: [{ name: 'admin', description: 'Workspace owner' }],
      });
      expect(init.data).toMatchObject({
        status: 'ok',
        base_url: `http://localhost:${PORT}`,
        dev_server_running: true,
        detected: { project: 'demo-shop', framework: 'Vite', package_manager: 'npm' },
      });
      expect(init.data.files.map((f: { path: string }) => f.path)).toEqual([
        '.refraction/config.yaml',
        '.gitignore',
        '.env.refraction',
        '.refraction/flows/_login.admin.yaml',
      ]);

      // 2. check_env: what is missing is the user's credentials and the login flow.
      let check = await t.call('refraction_check_env');
      expect(check.data.ready).toBe(false);
      expect(check.data.blockers.map((b: { id: string }) => b.id)).toEqual([
        'credentials:admin',
        'login_flow:admin',
      ]);

      // 3. The user fills in .env.refraction themselves (here, the test does).
      const envFile = join(PROJECT, '.env.refraction');
      await writeFile(
        envFile,
        (await readFile(envFile, 'utf8'))
          .replace('REFRACTION_ADMIN_USERNAME=', 'REFRACTION_ADMIN_USERNAME=admin@demo.test')
          .replace('REFRACTION_ADMIN_PASSWORD=', `REFRACTION_ADMIN_PASSWORD=${PASSWORD}`),
      );
      check = await t.call('refraction_check_env');
      expect(check.data.personas[0]).toMatchObject({
        username_set: true,
        password_set: true,
        login_flow: 'draft',
      });
      expect(check.data.blockers.map((b: { id: string }) => b.id)).toEqual(['login_flow:admin']);

      // 4. The user approves the seeded login flow (chat path), and the agent records it.
      const first = await t.call('refraction_flow_approve', { flow_id: '_login.admin' });
      expect(first.data.show_the_user).toContain('Open the login page');
      await t.call('refraction_flow_approve', {
        flow_id: '_login.admin',
        confirmation: {
          token: first.data.confirmation_token,
          user_said: 'yes, that is how we log in',
        },
      });
      await t.call('refraction_record_start', { flow_id: '_login.admin' });
      let r = await t.call('refraction_act', { step_id: 's1', action: 'navigate', url: '/login' });
      r = await t.call('refraction_act', {
        step_id: 's2',
        action: 'fill',
        ref: findRef(r.snapshot, 'textbox', 'Email'),
        value: '{{persona.username}}',
      });
      r = await t.call('refraction_act', {
        step_id: 's2',
        action: 'fill',
        ref: findRef(r.snapshot, 'textbox', 'Password'),
        value: '{{persona.password}}',
      });
      r = await t.call('refraction_act', {
        step_id: 's3',
        action: 'click',
        ref: findRef(r.snapshot, 'button', 'Sign in'),
      });
      await t.call('refraction_expect', { step_id: 's3', kind: 'url', expected: '/invoices' });
      const done = await t.call('refraction_record_finish');
      expect(done.data).toMatchObject({ flow_status: 'active', replay: { ok: true } });

      // 5. A real login check: ready.
      check = await t.call('refraction_check_env', { try_login: true });
      expect(check.data).toMatchObject({ ready: true, blockers: [] });
      expect(check.data.personas[0]).toMatchObject({
        login_flow: 'active',
        login_check: { class: 'passed' },
      });
      expect(check.data.next_step).toMatch(/Everything is ready/);

      // Nothing Refraction said contained the password, nor the username (snapshots show field values).
      expect(outputs).not.toContain(PASSWORD);
      expect(outputs).not.toContain('admin@demo.test');
      await t.close();
    },
    T,
  );

  it(
    'a second init changes nothing',
    async () => {
      const t = await connect();
      const before = await readFile(join(PROJECT, '.refraction/config.yaml'), 'utf8');
      const r = await t.call('refraction_init', {});
      expect(r.data.files.map((f: { action: string }) => f.action)).toEqual([
        'exists',
        'unchanged',
        'exists',
        'exists',
      ]);
      expect(await readFile(join(PROJECT, '.refraction/config.yaml'), 'utf8')).toBe(before);
      expect(await readFile(join(PROJECT, '.env.refraction'), 'utf8')).toContain(
        `REFRACTION_ADMIN_PASSWORD=${PASSWORD}`,
      );
      await t.close();
    },
    T,
  );

  it(
    'writes the agent rule into the file the user chose, and only there',
    async () => {
      await writeFile(join(PROJECT, 'CLAUDE.md'), '# Demo shop\n\nUse npm.\n');
      const t = await connect();
      const r = await t.call('refraction_init', { add_agent_rule: true });
      expect(r.data.files.at(-1)).toEqual({ path: 'CLAUDE.md', action: 'appended' });
      const text = await readFile(join(PROJECT, 'CLAUDE.md'), 'utf8');
      expect(text.startsWith('# Demo shop\n\nUse npm.\n')).toBe(true);
      expect(text).toContain('refraction_run');
      const cursor = await t.call('refraction_init', {
        add_agent_rule: true,
        agent_rule_target: 'cursor',
      });
      expect(cursor.data.files.at(-1)).toEqual({
        path: '.cursor/rules/refraction.mdc',
        action: 'created',
      });
      await t.close();
    },
    T,
  );

  it(
    'with the dev server stopped, that is the first thing it says, with the command',
    async () => {
      await demo?.close();
      demo = undefined;
      const t = await connect();
      const check = await t.call('refraction_check_env');
      expect(check.data.blockers[0]).toMatchObject({ id: 'dev_server' });
      expect(check.data.blockers[0].fix).toContain('`npm run dev`');
      await t.close();
    },
    T,
  );
});
