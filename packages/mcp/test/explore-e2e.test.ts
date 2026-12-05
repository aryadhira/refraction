/**
 * Plan 00007 step 5: refraction_explore through the built MCP server over stdio. On the destructive
 * app the crawl sends nothing but GET requests; on the demo app it crawls as a signed-in admin after
 * the login was recorded, and nothing it returns carries the credentials.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { findRef } from '@refraction/browser';
import { DEMO_ROOT, startDemoApp } from '@refraction/demo-app/start';
import { type DestructiveApp, startDestructiveApp } from '@refraction/destructive-app/start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SERVER = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));
const T = 180_000;

async function connect(project: string) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined && !e[0].startsWith('REFRACTION_'),
    ),
  );
  const client = new Client(
    { name: 'refraction-explore-e2e', version: '0.0.0' },
    { capabilities: {} },
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [SERVER],
      cwd: project,
      env: { ...env, REFRACTION_HEADLESS: '1', REFRACTION_PROJECT_DIR: project },
      stderr: 'pipe',
    }),
  );
  let outputs = '';
  async function call(name: string, args: Record<string, unknown> = {}) {
    const res = await client.callTool({ name, arguments: args });
    const texts = (res.content as { type: string; text: string }[]).map((c) => c.text);
    outputs += `${texts.join('\n')}\n`;
    if (res.isError) throw new Error(`${name} failed: ${texts.join('\n')}`);
    return {
      // biome-ignore lint/suspicious/noExplicitAny: tool results are untyped JSON in these tests
      data: JSON.parse(texts[0] ?? '{}') as Record<string, any>,
      snapshot: (texts[1] ?? '').replace(/^Snapshot:\n/, ''),
      text: texts[0] ?? '',
    };
  }
  return { call, outputs: () => outputs, close: () => client.close() };
}

describe('refraction_explore on the destructive app', () => {
  let app: DestructiveApp;
  let project: string;
  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('Build first: pnpm --filter refraction-mcp build');
    app = await startDestructiveApp();
    project = await mkdtemp(join(tmpdir(), 'refraction-explore-e2e-'));
    await mkdir(join(project, '.refraction'), { recursive: true });
    await writeFile(
      join(project, '.refraction/config.yaml'),
      `version: 1\nproject: t\nbase_url: ${app.url}\npersonas:\n  admin: {}\nexplore:\n  max_pages: 60\n`,
    );
  }, T);
  afterAll(async () => {
    await app?.close();
    await rm(project, { recursive: true, force: true });
  });

  it(
    'maps the app with GET requests only, lists the risky controls, and reports what it skipped',
    async () => {
      app.reset();
      const t = await connect(project);
      const r = await t.call('refraction_explore');
      // Nothing but GETs reached the app, and nothing else was contacted.
      expect(app.ledger().filter((e) => e.method !== 'GET')).toEqual([]);
      expect(app.ledger().map((e) => e.path)).not.toContain('/logout');
      expect(app.ledger().map((e) => e.path)).not.toContain('/delete/5');
      expect(r.data.stopped_because).toBe('done');
      expect(r.data.skipped.logout.examples).toContain('/logout');
      expect(r.data.skipped.risky.examples).toContain('/delete/5');
      const buttons = r.data.routes.find((x: { route: string }) => x.route === '/buttons');
      expect(buttons.risky.map((b: { name: string }) => b.name)).toEqual(
        expect.arrayContaining(['Delete account', 'Pay now', 'Hapus data', 'Remove']),
      );
      expect(
        r.data.routes.find((x: { route: string }) => x.route === '/items/:id').more_like_this,
      ).toBe(38);
      // The map is small; the details are in the file.
      expect(r.text.length).toBeLessThan(24_000);
      const full = JSON.parse(await readFile(join(project, r.data.full_data), 'utf8'));
      expect(full.pages.length).toBe(r.data.pages_visited);
      await t.close();
    },
    T,
  );
});

describe('refraction_explore on the demo app, signed in', () => {
  const PROJECT = join(DEMO_ROOT, '.refraction-e2e-explore');
  let demo: Awaited<ReturnType<typeof startDemoApp>>;
  beforeAll(async () => {
    demo = await startDemoApp(5191);
    await rm(PROJECT, { recursive: true, force: true });
    await mkdir(join(PROJECT, '.refraction'), { recursive: true });
    await writeFile(join(PROJECT, 'package.json'), '{ "private": true, "type": "module" }\n');
    await writeFile(
      join(PROJECT, '.refraction/config.yaml'),
      `version: 1\nproject: demo\nbase_url: ${demo.url}\npersonas:\n  admin: {}\n`,
    );
    await writeFile(
      join(PROJECT, '.env.refraction'),
      'REFRACTION_ADMIN_USERNAME=admin@demo.test\nREFRACTION_ADMIN_PASSWORD=admin-pass-123\n',
    );
  }, T);
  afterAll(async () => {
    await demo?.close();
  });

  it(
    'crawls as the admin after the login is recorded, and never returns the credentials',
    async () => {
      const t = await connect(PROJECT);
      await expect(t.call('refraction_explore', { persona: 'admin' })).rejects.toThrow(
        /not signed in yet/,
      );

      // Record the admin login the usual way.
      const login = {
        id: '_login.admin',
        name: 'Admin logs in',
        persona: 'admin',
        kind: 'login',
        steps: [
          { id: 's1', do: 'Open the login page' },
          { id: 's2', do: 'Enter the email and password' },
          { id: 's3', do: 'Sign in', expect: ['The invoices are shown'] },
        ],
      };
      await t.call('refraction_flow_save', { flow: login });
      const first = await t.call('refraction_flow_approve', { flow_id: '_login.admin' });
      await t.call('refraction_flow_approve', {
        flow_id: '_login.admin',
        confirmation: { token: first.data.confirmation_token, user_said: 'yes' },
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
      await t.call('refraction_act', {
        step_id: 's3',
        action: 'click',
        ref: findRef(r.snapshot, 'button', 'Sign in'),
      });
      await t.call('refraction_expect', { step_id: 's3', kind: 'url', expected: '/invoices' });
      expect((await t.call('refraction_record_finish')).data.flow_status).toBe('active');

      const map = await t.call('refraction_explore', { persona: 'admin', start_path: '/invoices' });
      expect(map.data.persona).toBe('admin');
      const form = map.data.routes.find((x: { route: string }) => x.route === '/invoices/new');
      expect(form.forms[0]).toMatchObject({
        fields: ['Customer', 'Item', 'Amount'],
        submit: 'Save as draft',
      });
      const list = map.data.routes.find((x: { route: string }) => x.route === '/invoices');
      expect(list.risky.map((b: { name: string }) => b.name)).toEqual(
        expect.arrayContaining(['Send invoice INV-0002', 'Delete invoice INV-0002']),
      );
      expect(map.data.layout.links.join(' ')).toContain('Invoices');

      expect(t.outputs()).not.toContain('admin-pass-123');
      expect(t.outputs()).not.toContain('admin@demo.test');
      expect(
        await readFile(join(PROJECT, '.refraction/explore/latest.json'), 'utf8'),
      ).not.toContain('admin@demo.test');
      await t.close();
    },
    T,
  );
});
