/**
 * M0 exit criterion (plan 00001 step 8): an agent, simulated here, records a login flow and a
 * "create invoice" flow through the MCP tools; Refraction generates the specs; they replay 10/10.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { findRef } from '@refraction/browser';
import { DEMO_ROOT, startDemoApp } from '@refraction/demo-app/start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PORT = 5197;
const SERVER = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));
const PROJECT = join(DEMO_ROOT, '.refraction-e2e');
const SECRETS = {
  REFRACTION_ADMIN_USERNAME: 'admin@demo.test',
  REFRACTION_ADMIN_PASSWORD: 'admin-pass-123',
};

type ToolResult = { data: Record<string, unknown>; snapshot: string };

describe('M0 record → codegen → replay through MCP', () => {
  let demo: Awaited<ReturnType<typeof startDemoApp>>;
  let client: Client;
  /** Everything the server returned, to check that no credential ever comes back. */
  let outputs = '';

  async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    const res = await client.callTool({ name, arguments: args });
    const texts = (res.content as { type: string; text: string }[]).map((c) => c.text);
    outputs += `${texts.join('\n')}\n`;
    if (res.isError) throw new Error(`${name} failed: ${texts.join('\n')}`);
    return {
      data: JSON.parse(texts[0] ?? '{}'),
      snapshot: (texts[1] ?? '').replace(/^Snapshot:\n/, ''),
    };
  }

  /** Save a flow and approve it the way an agent does on a host that can't ask the user. */
  async function saveAndApprove(
    flow: { id: string; [k: string]: unknown },
    riskySteps: string[] = [],
  ) {
    await call('refraction_flow_save', { flow });
    const first = await call('refraction_flow_approve', {
      flow_id: flow.id,
      approved_risky_steps: riskySteps,
    });
    expect(first.data.status).toBe('needs_user_confirmation');
    return call('refraction_flow_approve', {
      flow_id: flow.id,
      approved_risky_steps: riskySteps,
      confirmation: { token: first.data.confirmation_token, user_said: 'yes, that is right' },
    });
  }
  async function startFlow(flow: { id: string; [k: string]: unknown }, riskySteps: string[] = []) {
    await saveAndApprove(flow, riskySteps);
    return call('refraction_record_start', { flow_id: flow.id });
  }

  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('Build first: pnpm --filter refraction-mcp build');
    demo = await startDemoApp(PORT);
    await rm(PROJECT, { recursive: true, force: true });
    await mkdir(join(PROJECT, '.refraction'), { recursive: true });
    await writeFile(
      join(PROJECT, '.refraction/config.yaml'),
      [
        'version: 1',
        'project: demo-e2e',
        `base_url: ${demo.url}`,
        'personas:',
        '  admin:',
        '    description: Workspace owner',
      ].join('\n'),
    );
    await writeFile(join(PROJECT, 'package.json'), '{ "private": true, "type": "module" }\n');

    const env = Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
    );
    client = new Client({ name: 'refraction-e2e', version: '0.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        cwd: PROJECT,
        env: { ...env, ...SECRETS, REFRACTION_HEADLESS: '1', REFRACTION_PROJECT_DIR: PROJECT },
        stderr: 'pipe',
      }),
    );
  }, 120_000);

  afterAll(async () => {
    await client?.close();
    await demo?.close();
  });

  it('lists the tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'refraction_act',
      'refraction_check_env',
      'refraction_expect',
      'refraction_explore',
      'refraction_flow_approve',
      'refraction_flow_delete',
      'refraction_flow_get',
      'refraction_flow_list',
      'refraction_flow_save',
      'refraction_init',
      'refraction_record_abort',
      'refraction_record_finish',
      'refraction_record_start',
      'refraction_report',
      'refraction_reset',
      'refraction_run',
      'refraction_run_get',
      'refraction_snapshot',
    ]);
  });

  it('refuses to record a flow before the persona has logged in', async () => {
    await expect(
      startFlow({
        id: 'early',
        name: 'Too early',
        persona: 'admin',
        steps: [{ id: 's1', do: 'Open the app' }],
      }),
    ).rejects.toThrow(/not logged in yet/);
  });

  it('records the admin login flow and replays it', async () => {
    await startFlow({
      id: '_login.admin',
      name: 'Admin logs in',
      persona: 'admin',
      kind: 'login',
      steps: [
        { id: 's1', do: 'Open the login page' },
        { id: 's2', do: 'Enter email and password' },
        { id: 's3', do: 'Sign in', expect: ['The Invoices page is shown'] },
      ],
    });
    let r = await call('refraction_act', { step_id: 's1', action: 'navigate', url: '/login' });
    r = await call('refraction_act', {
      step_id: 's2',
      action: 'fill',
      ref: findRef(r.snapshot, 'textbox', 'Email'),
      value: '{{persona.username}}',
    });
    r = await call('refraction_act', {
      step_id: 's2',
      action: 'fill',
      ref: findRef(r.snapshot, 'textbox', 'Password'),
      value: '{{persona.password}}',
    });
    r = await call('refraction_act', {
      step_id: 's3',
      action: 'click',
      ref: findRef(r.snapshot, 'button', 'Sign in'),
    });
    await call('refraction_expect', { step_id: 's3', kind: 'url', expected: '/invoices' });
    r = await call('refraction_snapshot');
    await call('refraction_expect', {
      step_id: 's3',
      kind: 'visible',
      ref: findRef(r.snapshot, 'heading', 'Invoices'),
    });

    const done = await call('refraction_record_finish');
    expect(done.data.replay).toMatchObject({ ok: true, class: 'passed' });
    // Snapshots show field values; the credentials must not reach the agent (ADR-0007).
    expect(outputs).not.toContain(SECRETS.REFRACTION_ADMIN_PASSWORD);
    expect(outputs).not.toContain(SECRETS.REFRACTION_ADMIN_USERNAME);
  }, 120_000);

  it('records "create invoice" and replays it', async () => {
    await startFlow({
      id: 'create-invoice',
      name: 'Admin creates a draft invoice',
      persona: 'admin',
      steps: [
        { id: 's1', do: 'Open the Invoices page' },
        { id: 's2', do: 'Click "New invoice"' },
        {
          id: 's3',
          do: 'Choose customer "Acme Corp", item "Consulting", amount 1,000,000',
          expect: ['The total shows "Rp 1.000.000"'],
        },
        { id: 's4', do: 'Click "Save as draft"', expect: ['"Invoice saved" is shown'] },
      ],
    });
    let r = await call('refraction_act', { step_id: 's1', action: 'navigate', url: '/invoices' });
    r = await call('refraction_act', {
      step_id: 's2',
      action: 'click',
      ref: findRef(r.snapshot, 'link', 'New invoice'),
    });
    r = await call('refraction_act', {
      step_id: 's3',
      action: 'select',
      ref: findRef(r.snapshot, 'combobox', 'Customer'),
      value: 'Acme Corp',
    });
    r = await call('refraction_act', {
      step_id: 's3',
      action: 'fill',
      ref: findRef(r.snapshot, 'textbox', 'Item'),
      value: 'Consulting',
    });
    r = await call('refraction_act', {
      step_id: 's3',
      action: 'fill',
      ref: findRef(r.snapshot, 'spinbutton', 'Amount'),
      value: '1000000',
    });
    r = await call('refraction_expect', {
      step_id: 's3',
      kind: 'text',
      ref: findRef(r.snapshot, 'status'),
      expected: 'Rp 1.000.000',
    });
    r = await call('refraction_act', {
      step_id: 's4',
      action: 'click',
      ref: findRef(r.snapshot, 'button', 'Save as draft'),
    });
    await call('refraction_expect', {
      step_id: 's4',
      kind: 'text',
      ref: findRef(r.snapshot, 'status'),
      expected: 'Invoice saved',
    });
    await call('refraction_expect', { step_id: 's4', kind: 'url', expected: '/invoices' });

    const done = await call('refraction_record_finish');
    expect(done.data.replay).toMatchObject({ ok: true, class: 'passed' });
    // The real flows trip no guardrail: nothing was blocked or needed approval.
    expect(done.data.guardrail).toMatchObject({
      counts: { blocked: 0, needs_approval: 0, skipped: 0, dismissed: 0 },
    });
  }, 120_000);

  it('blocks a risky click while recording, and the agent can carry on', async () => {
    await startFlow({
      id: 'try-delete',
      name: 'Agent tries to delete an invoice',
      persona: 'admin',
      steps: [
        { id: 's1', do: 'Open the Invoices page' },
        { id: 's2', do: 'Delete one' },
      ],
    });
    let r = await call('refraction_act', { step_id: 's1', action: 'navigate', url: '/invoices' });
    for (const name of ['Delete invoice INV-0002', 'Send invoice INV-0002']) {
      await expect(
        call('refraction_act', {
          step_id: 's2',
          action: 'click',
          ref: findRef(r.snapshot, 'button', name),
        }),
      ).rejects.toThrow(/BLOCKED by Refraction guardrail layer 3[\s\S]*only the user/);
    }
    // Nothing happened: the invoice is still there and the session still works.
    r = await call('refraction_snapshot');
    expect(r.snapshot).toContain('Delete invoice INV-0002');
    const next = await call('refraction_act', {
      step_id: 's2',
      action: 'click',
      ref: findRef(r.snapshot, 'link', 'New invoice'),
    });
    expect(next.snapshot).toContain('Save as draft');
    await call('refraction_record_abort');
  }, 120_000);

  it('generated files contain no secrets and only robust locators', async () => {
    const dir = join(PROJECT, 'tests/refraction');
    const files = await readdir(dir);
    expect(files).toEqual(
      expect.arrayContaining([
        '_login.admin.setup.ts',
        'create-invoice.spec.ts',
        'playwright.config.ts',
      ]),
    );
    for (const f of [
      ...files.filter((f) => f.endsWith('.ts')).map((f) => join(dir, f)),
      join(PROJECT, '.refraction/recordings/_login.admin.json'),
      join(PROJECT, '.refraction/recordings/create-invoice.json'),
    ]) {
      const text = await readFile(f, 'utf8');
      expect(text, f).not.toContain(SECRETS.REFRACTION_ADMIN_PASSWORD);
      expect(text, f).not.toMatch(/\.locator\(|\.nth\(/);
    }
    const spec = await readFile(join(dir, 'create-invoice.spec.ts'), 'utf8');
    // Role-based locators win over label/text fallbacks built from concatenated text.
    expect(spec).toContain("getByRole('combobox', { name: 'Customer', exact: true })");
    expect(spec).toContain("getByRole('status')).toContainText('Invoice saved')");
    expect(spec).not.toMatch(/getByLabel\('Customer.+'\)/);
  });

  it('replays the flow 10 out of 10 times', async () => {
    const r = await call('refraction_run', { flow_ids: ['create-invoice'], repeat_each: 10 });
    expect(r.data).toMatchObject({ ok: true, summary: { passed: 1, bug: 0, flaky: 0, env: 0 } });
    const flows = r.data.flows as Record<string, unknown>[];
    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({
      flow_id: 'create-invoice',
      class: 'passed',
      repetitions: { total: 10, not_passed: 0 },
    });
  }, 300_000);

  it('a wrong password is env, not a bug: the login and the flows after it say so', async () => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const wrong = new Client({ name: 'refraction-e2e-wrong-password', version: '0.0.0' });
    await wrong.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        cwd: PROJECT,
        env: {
          ...env,
          ...SECRETS,
          REFRACTION_ADMIN_PASSWORD: 'not-the-password',
          REFRACTION_HEADLESS: '1',
          REFRACTION_PROJECT_DIR: PROJECT,
          REFRACTION_TIMEOUT_MS: '2000',
        },
        stderr: 'pipe',
      }),
    );
    try {
      const res = await wrong.callTool({
        name: 'refraction_run',
        arguments: { flow_ids: ['create-invoice'] },
      });
      const data = JSON.parse((res.content as { text: string }[])[0]?.text ?? '{}') as {
        flows: { flow_id: string; class: string; reason: string }[];
      };
      const byId = Object.fromEntries(data.flows.map((f) => [f.flow_id, f]));
      expect(byId['_login.admin']).toMatchObject({ class: 'env' });
      expect(byId['_login.admin']?.reason).toMatch(/login did not succeed/);
      expect(byId['create-invoice']).toMatchObject({ class: 'env' });
      expect(byId['create-invoice']?.reason).toMatch(/login for persona "admin" failed/);
    } finally {
      await wrong.close();
    }
  }, 120_000);
});
