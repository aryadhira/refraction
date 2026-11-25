/**
 * Plan 00005 step 7: reset, report and retention through the built MCP server over stdio. The
 * destructive app's /counter page says "Items: N" and only "Items: 1" is right the first time, so a
 * flow on it passes only if the data was put back. The ledger counts every reset that happened.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { findRef } from '@refraction/browser';
import { DEMO_ROOT } from '@refraction/demo-app/start';
import { type DestructiveApp, startDestructiveApp } from '@refraction/destructive-app/start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SERVER = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));
// Inside the demo app so that `@playwright/test` resolves from its node_modules.
const PROJECT = join(DEMO_ROOT, '.refraction-e2e-reset');
const T = 240_000;

const COUNTER = {
  id: 'counter-flow',
  name: 'Admin adds an item',
  persona: 'admin',
  steps: [
    { id: 's1', do: 'Open the Counter page', expect: ['The Counter heading is visible'] },
    { id: 's2', do: 'Add an item', expect: ['The page says "Items: 1"'] },
  ],
};
const DRIFT = {
  id: 'drift-flow',
  name: 'Admin opens the details',
  persona: 'admin',
  steps: [
    { id: 's1', do: 'Open the Drift page', expect: ['The Drift heading is visible'] },
    { id: 's2', do: 'Open the details', expect: ['The page says "Details opened"'] },
  ],
};

interface FlowResult {
  flow_id: string;
  class: string;
  reason: string;
  expected?: string;
  received?: string;
  repetitions?: { total: number; not_passed: number };
}
interface RunData {
  run_id: string;
  ok: boolean;
  run_dir: string;
  report?: { path: string; bytes: number; images_omitted?: number };
  reset?: { ok: boolean; exit_code?: number };
  pruned_runs?: number;
  flows: FlowResult[];
}

describe('reset, report and retention, end to end', () => {
  let app: DestructiveApp;

  async function connect() {
    const env = Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const client = new Client(
      { name: 'refraction-reset-e2e', version: '0.0.0' },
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
          REFRACTION_TIMEOUT_MS: '2000',
        },
        stderr: 'pipe',
      }),
    );
    async function call(name: string, args: Record<string, unknown> = {}) {
      const res = await client.callTool({ name, arguments: args });
      const texts = (res.content as { type: string; text: string }[]).map((c) => c.text);
      if (res.isError) throw new Error(`${name} failed: ${texts.join('\n')}`);
      return {
        // biome-ignore lint/suspicious/noExplicitAny: tool results are untyped JSON in these tests
        data: JSON.parse(texts[0] ?? '{}') as Record<string, any>,
        snapshot: (texts[1] ?? '').replace(/^Snapshot:\n/, ''),
      };
    }
    return { call, close: () => client.close() };
  }
  type Session = Awaited<ReturnType<typeof connect>>;

  async function approve(t: Session, flow: { id: string }) {
    await t.call('refraction_flow_save', { flow });
    const first = await t.call('refraction_flow_approve', { flow_id: flow.id });
    await t.call('refraction_flow_approve', {
      flow_id: flow.id,
      confirmation: { token: first.data.confirmation_token, user_said: 'yes' },
    });
  }

  async function recordCounter(t: Session) {
    await t.call('refraction_record_start', { flow_id: 'counter-flow' });
    let r = await t.call('refraction_act', { step_id: 's1', action: 'navigate', url: '/counter' });
    await t.call('refraction_expect', {
      step_id: 's1',
      kind: 'visible',
      ref: findRef(r.snapshot, 'heading', 'Counter'),
    });
    r = await t.call('refraction_snapshot');
    r = await t.call('refraction_act', {
      step_id: 's2',
      action: 'click',
      ref: findRef(r.snapshot, 'button', 'Add item'),
    });
    await t.call('refraction_expect', {
      step_id: 's2',
      kind: 'text',
      ref: findRef(r.snapshot, 'status'),
      expected: 'Items: 1',
    });
    return t.call('refraction_record_finish');
  }

  async function recordDrift(t: Session) {
    await t.call('refraction_record_start', { flow_id: 'drift-flow' });
    let r = await t.call('refraction_act', { step_id: 's1', action: 'navigate', url: '/drift' });
    await t.call('refraction_expect', {
      step_id: 's1',
      kind: 'visible',
      ref: findRef(r.snapshot, 'heading', 'Drift'),
    });
    r = await t.call('refraction_snapshot');
    r = await t.call('refraction_act', {
      step_id: 's2',
      action: 'click',
      ref: findRef(r.snapshot, 'button', 'Open details'),
    });
    await t.call('refraction_expect', {
      step_id: 's2',
      kind: 'text',
      ref: findRef(r.snapshot, 'status'),
      expected: 'Details opened',
    });
    return t.call('refraction_record_finish');
  }

  const run = async (t: Session, args: Record<string, unknown> = {}) =>
    (await t.call('refraction_run', args)).data as RunData;
  const only = (d: RunData, id: string) => {
    const f = d.flows.find((x) => x.flow_id === id);
    if (!f) throw new Error(`no result for ${id}`);
    return f;
  };
  const resets = () => app.ledger().filter((e) => e.path === '/api/counter/reset').length;
  const runFolders = async () =>
    (await readdir(join(PROJECT, '.refraction/runs'))).filter((n) =>
      existsSync(join(PROJECT, '.refraction/runs', n, 'run.json')),
    );

  /** The project's config; `reset` and `keepRuns` change from test to test. */
  async function setConfig(opts: { reset?: string; keepRuns?: number } = {}) {
    await writeFile(
      join(PROJECT, '.refraction/config.yaml'),
      [
        'version: 1',
        'project: reset-e2e',
        `base_url: ${app.url}`,
        'personas:',
        '  admin: {}',
        ...(opts.reset ? [`reset_command: ${opts.reset}`] : []),
        'run:',
        '  retries: 1',
        `  keep_runs: ${opts.keepRuns ?? 50}`,
      ].join('\n'),
    );
  }

  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('Build first: pnpm --filter refraction-mcp build');
    app = await startDestructiveApp();
    await rm(PROJECT, { recursive: true, force: true });
    await mkdir(join(PROJECT, '.refraction/.auth'), { recursive: true });
    await writeFile(
      join(PROJECT, '.refraction/.auth/admin.json'),
      JSON.stringify({ cookies: [], origins: [] }),
    );
    await writeFile(join(PROJECT, 'package.json'), '{ "private": true, "type": "module" }\n');
    // The reset command: put the counter back through the app's own endpoint.
    await writeFile(
      join(PROJECT, 'reset.mjs'),
      `const res = await fetch('${app.url}/api/counter/reset', { method: 'POST' });\nprocess.exit(res.ok ? 0 : 1);\n`,
    );
    await writeFile(
      join(PROJECT, 'fail-reset.mjs'),
      "console.error('db is down'); process.exit(3);\n",
    );
    await setConfig({ reset: 'node reset.mjs' });
  }, T);
  afterAll(async () => {
    await app?.close();
  });

  it(
    'records from a known state, and the replay that ends the recording resets first',
    async () => {
      app.reset();
      const t = await connect();
      await approve(t, COUNTER);
      const done = await recordCounter(t);
      // One reset before the recording started, one before the replay. Without the second, the replay
      // would see "Items: 2" and the flow would not become active.
      expect(resets()).toBe(2);
      expect(done.data).toMatchObject({
        flow_status: 'active',
        replay: { ok: true, class: 'passed' },
      });
      await t.close();
    },
    T,
  );

  it(
    'three repetitions pass because the data is put back before each: one reset per start, none extra',
    async () => {
      app.reset();
      const t = await connect();
      const r = await run(t, { flow_ids: ['counter-flow'], repeat_each: 3 });
      expect(r.ok).toBe(true);
      expect(only(r, 'counter-flow')).toMatchObject({
        class: 'passed',
        repetitions: { total: 3, not_passed: 0 },
      });
      // The runner resets once before Playwright; the fixture resets before repetitions 2 and 3.
      expect(resets()).toBe(3);
      expect(r.reset).toMatchObject({ ok: true, exit_code: 0 });
      await t.close();
    },
    T,
  );

  it(
    'a retry starts from a known state too',
    async () => {
      const t = await connect();
      await approve(t, DRIFT);
      await recordDrift(t);
      app.reset();
      app.setMode('flaky'); // the first click fails, the retry works
      const r = await run(t, { flow_ids: ['drift-flow'] });
      expect(only(r, 'drift-flow').class).toBe('flaky');
      expect(resets()).toBe(2); // before the run, and before the retry
      await t.close();
    },
    T,
  );

  it(
    'control: without a reset command the second repetition sees the first one’s data',
    async () => {
      await setConfig({});
      app.reset();
      const t = await connect();
      const r = await run(t, { flow_ids: ['counter-flow'], repeat_each: 3 });
      const f = only(r, 'counter-flow');
      expect(f).toMatchObject({ class: 'bug', repetitions: { total: 3, not_passed: 2 } });
      expect(f.expected).toContain('Items: 1');
      // The second repetition saw "Items: 2" and its retry (also unreset) saw "Items: 3": the last
      // attempt is what is reported. Never "Items: 1", which is what the data would be after a reset.
      expect(f.received).toMatch(/Items: [23]/);
      expect(f.received).not.toContain('Items: 1');
      expect(resets()).toBe(0);
      expect(r.reset).toBeUndefined();

      // The report of this failing run shows what was expected and what was seen, with the screenshot.
      expect(r.report?.path).toBe(`${r.run_dir}/report.html`);
      const html = await readFile(join(PROJECT, r.report?.path ?? 'missing'), 'utf8');
      expect(html).toContain('Admin adds an item');
      expect(html).toContain('Expected: ');
      expect(html).toMatch(/Items: [23]/);
      expect(html).toContain('data:image/jpeg;base64,');
      expect(html).not.toMatch(/<script/i);
      await t.close();
      await setConfig({ reset: 'node reset.mjs' });
    },
    T,
  );

  it(
    'a reset that fails stops the run: every flow is env, with the output, and Playwright never starts',
    async () => {
      await setConfig({ reset: 'node fail-reset.mjs' });
      const t = await connect();
      const r = await run(t, { flow_ids: ['counter-flow'] });
      const f = only(r, 'counter-flow');
      expect(f.class).toBe('env');
      expect(f.reason).toMatch(/reset command failed.*nothing was run/s);
      expect(f.reason).toContain('db is down');
      expect(f.reason).toContain('exited with 3');
      expect(r.reset).toMatchObject({ ok: false, exit_code: 3 });
      expect(existsSync(join(PROJECT, r.run_dir, 'playwright.json'))).toBe(false);

      // Recording refuses to start from an unknown state, and no browser is opened.
      await expect(t.call('refraction_record_start', { flow_id: 'counter-flow' })).rejects.toThrow(
        /reset command failed, so recording did not start.*db is down/s,
      );
      await t.close();
      await setConfig({ reset: 'node reset.mjs' });
    },
    T,
  );

  it(
    'refraction_reset runs the command from the config, shows what it ran, and says when there is none',
    async () => {
      app.reset();
      const t = await connect();
      const ok = await t.call('refraction_reset');
      expect(ok.data).toMatchObject({
        ran: true,
        ok: true,
        exit_code: 0,
        command: 'node reset.mjs',
      });
      expect(resets()).toBe(1);

      await setConfig({ reset: 'node fail-reset.mjs' });
      const bad = await t.call('refraction_reset');
      expect(bad.data).toMatchObject({ ran: true, ok: false, exit_code: 3 });
      expect(bad.data.output_tail).toContain('db is down');

      await setConfig({});
      const none = await t.call('refraction_reset');
      expect(none.data.ran).toBe(false);
      expect(none.data.message).toMatch(/no reset_command/);
      await t.close();
      await setConfig({ reset: 'node reset.mjs' });
    },
    T,
  );

  it(
    'refraction_report returns the latest report, and writes it again if it was deleted',
    async () => {
      const t = await connect();
      const r = await run(t, { flow_ids: ['counter-flow'] });
      const file = join(PROJECT, r.report?.path ?? 'missing');
      expect(existsSync(file)).toBe(true);

      const got = await t.call('refraction_report');
      expect(got.data).toMatchObject({ run_id: r.run_id, path: r.report?.path });
      expect(got.data.url).toMatch(/^file:\/\/.*report\.html$/);
      expect(got.data.bytes).toBe((await stat(file)).size);

      await rm(file);
      await t.call('refraction_report', { run_id: r.run_id });
      expect(existsSync(file)).toBe(true);
      expect(await readFile(file, 'utf8')).toContain('1 passed');
      await expect(t.call('refraction_report', { run_id: 'nope' })).rejects.toThrow(
        /No run "nope"/,
      );
      await t.close();
    },
    T,
  );

  it(
    'keeps only the newest runs, and leaves anything that is not a run alone',
    async () => {
      await setConfig({ reset: 'node reset.mjs', keepRuns: 2 });
      const runs = join(PROJECT, '.refraction/runs');
      await mkdir(join(runs, 'adhoc'), { recursive: true });
      await writeFile(join(runs, 'adhoc', 'note.txt'), 'mine');
      await mkdir(join(runs, '20200101-000000-dead'), { recursive: true }); // looks like a run, has no run.json
      const t = await connect();
      let last: RunData | undefined;
      for (let i = 0; i < 3; i++) last = await run(t, { flow_ids: ['counter-flow'] });
      const left = await runFolders();
      expect(left).toHaveLength(2);
      expect(left).toContain(last?.run_id);
      expect(last?.pruned_runs).toBeGreaterThan(0);
      expect(existsSync(join(runs, 'adhoc', 'note.txt'))).toBe(true);
      expect(existsSync(join(runs, '20200101-000000-dead'))).toBe(true);
      await t.close();
      await setConfig({ reset: 'node reset.mjs' });
    },
    T,
  );
});
