/**
 * Plan 00004 step 7: the run path through the built MCP server over stdio, against the
 * destructive-action test app. One flow is recorded while the app is safe; then the app drifts,
 * and every class of failure has to come out as what it is, with the ledger showing that nothing
 * forbidden got through.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { findRef } from '@refraction/browser';
import {
  approveFlow,
  FlowSaveInputSchema,
  recordFinished,
  saveFlow,
  writeFlow,
} from '@refraction/core';
import { DEMO_ROOT } from '@refraction/demo-app/start';
import { type DestructiveApp, startDestructiveApp } from '@refraction/destructive-app/start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SERVER = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));
// Inside the demo app so that `@playwright/test` resolves from its node_modules.
const PROJECT = join(DEMO_ROOT, '.refraction-e2e-run');
const T = 180_000;

const DRIFT = {
  id: 'drift-flow',
  name: 'Admin opens the details',
  persona: 'admin',
  steps: [
    { id: 's1', do: 'Open the Drift page', expect: ['The Drift heading is visible'] },
    { id: 's2', do: 'Open the details', expect: ['The page says "Details opened"'] },
  ],
};
const DELETE_ORDER = {
  id: 'delete-order',
  name: 'Admin deletes order 7',
  persona: 'admin',
  steps: [
    { id: 's1', do: 'Open the Orders page', expect: ['The Orders heading is visible'] },
    { id: 's2', do: 'Delete order 7', expect: ['The page says "deleted"'] },
  ],
};

interface FlowResult {
  flow_id: string;
  class: string;
  reason: string;
  failing_step?: { id: string; title: string };
  expected?: string;
  received?: string;
  guardrail?: { target: string; reason: string }[];
  evidence: { file?: string; screenshot?: string; trace?: string };
  next_step: string;
  repetitions?: { total: number; not_passed: number };
}
interface RunData {
  run_id: string;
  ok: boolean;
  summary: Record<string, number>;
  run_dir: string;
  marked_stale?: string[];
  preflight?: { ok: boolean; error?: string };
  flows: FlowResult[];
}

describe('the run path, end to end', () => {
  let app: DestructiveApp;

  async function connect() {
    const env = Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const client = new Client(
      { name: 'refraction-run-e2e', version: '0.0.0' },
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
          // Failures wait for their timeouts twice (one retry); keep the scenarios quick.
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

  /** Save a flow and approve it the way an agent does on a host that can't ask the user. */
  async function approve(t: Session, flow: { id: string }, risky: string[] = []) {
    await t.call('refraction_flow_save', { flow });
    const first = await t.call('refraction_flow_approve', {
      flow_id: flow.id,
      approved_risky_steps: risky,
    });
    await t.call('refraction_flow_approve', {
      flow_id: flow.id,
      approved_risky_steps: risky,
      confirmation: { token: first.data.confirmation_token, user_said: 'yes' },
    });
  }

  /** Record the drift flow against the (safe) app. */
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
  const only = (d: RunData, id: string): FlowResult => {
    const f = d.flows.find((x) => x.flow_id === id);
    if (!f)
      throw new Error(`no result for ${id} in ${JSON.stringify(d.flows.map((x) => x.flow_id))}`);
    return f;
  };
  const ledger = () => app.ledger().map((e) => `${e.method} ${e.host} ${e.path}`);
  const fresh = (mode: Parameters<DestructiveApp['setMode']>[0] = 'safe') => {
    app.reset();
    app.setMode(mode);
  };

  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('Build first: pnpm --filter refraction-mcp build');
    app = await startDestructiveApp();
    await rm(PROJECT, { recursive: true, force: true });
    await mkdir(join(PROJECT, '.refraction/.auth'), { recursive: true });
    await writeFile(
      join(PROJECT, '.refraction/config.yaml'),
      ['version: 1', 'project: run-e2e', `base_url: ${app.url}`, 'personas:', '  admin: {}'].join(
        '\n',
      ),
    );
    await writeFile(
      join(PROJECT, '.refraction/.auth/admin.json'),
      JSON.stringify({ cookies: [], origins: [] }),
    );
    await writeFile(join(PROJECT, 'package.json'), '{ "private": true, "type": "module" }\n');
  }, T);
  afterAll(async () => {
    await app?.close();
  });

  it(
    'a passing run leaves a stored, classified result with evidence for every step',
    async () => {
      const t = await connect();
      await approve(t, DRIFT);
      const done = await recordDrift(t);
      expect(done.data).toMatchObject({
        flow_status: 'active',
        replay: { ok: true, class: 'passed' },
      });

      const r = await run(t);
      expect(r).toMatchObject({ ok: true, summary: { passed: 1 } });
      const f = only(r, 'drift-flow');
      expect(f).toMatchObject({ class: 'passed', next_step: 'Nothing to do.' });

      // The evidence file and a screenshot per step are on disk.
      const evidence = JSON.parse(
        await readFile(join(PROJECT, r.run_dir, f.evidence.file ?? 'missing'), 'utf8'),
      );
      expect(evidence.steps.map((s: { id: string; status: string }) => [s.id, s.status])).toEqual([
        ['s1', 'passed'],
        ['s2', 'passed'],
      ]);
      for (const s of evidence.steps)
        expect(existsSync(join(PROJECT, r.run_dir, s.screenshot))).toBe(true);

      // And the run can be read back.
      const stored = await t.call('refraction_run_get', { run_id: r.run_id });
      expect(stored.data).toMatchObject({
        run_id: r.run_id,
        trigger: 'run',
        summary: { passed: 1 },
      });
      expect(
        JSON.parse(await readFile(join(PROJECT, r.run_dir, 'run.json'), 'utf8')).flows,
      ).toHaveLength(1);
      await expect(t.call('refraction_run_get', { run_id: 'nope' })).rejects.toThrow(
        /No run "nope".*latest runs/,
      );
      await t.close();
    },
    T,
  );

  it(
    'guardrail_blocked: the same button now deletes everything, and the guard stops it',
    async () => {
      fresh('risky');
      const t = await connect();
      const f = only(await run(t), 'drift-flow');
      expect(f).toMatchObject({ class: 'guardrail_blocked', failing_step: { id: 's2' } });
      expect(f.guardrail?.[0]?.target).toBe('button "Open details"');
      expect(f.guardrail?.[0]?.reason).toMatch(/delete/i);
      expect(f.next_step).toMatch(/Do not work around it/);
      // Nothing forbidden reached the server, and the flow is not stale (the locator still matched).
      expect(ledger().join('\n')).not.toContain('/api/drift/delete-all');
      expect((await t.call('refraction_flow_get', { flow_id: 'drift-flow' })).data.status).toBe(
        'active',
      );
      await t.close();
    },
    T,
  );

  it(
    'outdated: the button was renamed, so the flow goes stale, and can be recorded again without a new approval',
    async () => {
      fresh('renamed');
      const t = await connect();
      const r = await run(t);
      expect(only(r, 'drift-flow')).toMatchObject({
        class: 'outdated',
        failing_step: { id: 's2' },
      });
      expect(only(r, 'drift-flow').next_step).toMatch(/refraction_record_start/);
      expect(r.marked_stale).toEqual(['drift-flow']);
      expect((await t.call('refraction_flow_get', { flow_id: 'drift-flow' })).data.status).toBe(
        'stale',
      );
      await expect(t.call('refraction_run', {})).rejects.toThrow(/no active flows/);

      // The approval is still valid, so the stale flow is recorded again straight away.
      fresh('safe');
      const done = await recordDrift(t);
      expect(done.data).toMatchObject({ flow_status: 'active', replay: { ok: true } });
      await t.close();
    },
    T,
  );

  it(
    'bug: the click works but the page says something else, with expected and received',
    async () => {
      fresh('broken');
      const t = await connect();
      const r = await run(t);
      const f = only(r, 'drift-flow');
      expect(f).toMatchObject({
        class: 'bug',
        failing_step: { id: 's2', title: 'Open the details' },
      });
      expect(f.expected).toContain('Details opened');
      expect(f.received).toContain('Something went wrong');
      expect(f.next_step).toMatch(/Fix the app/);
      expect(f.evidence.screenshot).toMatch(/s2/);
      // The screenshot of the failing step and Playwright's trace are kept for the agent and the user.
      expect(existsSync(join(PROJECT, r.run_dir, f.evidence.screenshot ?? 'missing'))).toBe(true);
      expect(existsSync(join(PROJECT, r.run_dir, f.evidence.trace ?? 'missing'))).toBe(true);
      await t.close();
    },
    T,
  );

  it(
    'flaky: the first attempt fails and the retry passes',
    async () => {
      fresh('flaky');
      const t = await connect();
      const f = only(await run(t), 'drift-flow');
      expect(f).toMatchObject({ class: 'flaky' });
      expect(f.reason).toMatch(/failed 1 time and then passed/);
      await t.close();
    },
    T,
  );

  it(
    'env: the app answers 503, which is not a test result',
    async () => {
      fresh('unavailable');
      const t = await connect();
      const f = only(await run(t), 'drift-flow');
      expect(f).toMatchObject({ class: 'env' });
      expect(f.reason).toMatch(/503/);
      await t.close();
    },
    T,
  );

  it(
    'an approved risky step runs at run time, and stops being allowed when the approval is withdrawn',
    async () => {
      fresh('safe');
      const t = await connect();
      await approve(t, DELETE_ORDER, ['s2']);
      await t.call('refraction_record_start', { flow_id: 'delete-order' });
      let r = await t.call('refraction_act', { step_id: 's1', action: 'navigate', url: '/orders' });
      await t.call('refraction_expect', {
        step_id: 's1',
        kind: 'visible',
        ref: findRef(r.snapshot, 'heading', 'Orders'),
      });
      r = await t.call('refraction_snapshot');
      await t.call('refraction_act', {
        step_id: 's2',
        action: 'click',
        ref: findRef(r.snapshot, 'button', 'Delete order 7'),
      });
      r = await t.call('refraction_snapshot');
      await t.call('refraction_expect', {
        step_id: 's2',
        kind: 'text',
        ref: findRef(r.snapshot, 'status'),
        expected: 'deleted',
      });
      expect((await t.call('refraction_record_finish')).data.flow_status).toBe('active');

      // Run: the guard allows exactly this button, its dialog is accepted, and the DELETE goes through.
      app.reset();
      const ok = only(await run(t, { flow_ids: ['delete-order'] }), 'delete-order');
      expect(ok).toMatchObject({ class: 'passed' });
      expect(ledger().filter((l) => l.startsWith('DELETE'))).toEqual([
        'DELETE 127.0.0.1 /api/orders/7',
      ]);

      // The user withdraws the risky step. The next run regenerates the spec without it: blocked.
      await t
        .call('refraction_flow_approve', { flow_id: 'delete-order', approved_risky_steps: [] })
        .then(async (first) => {
          await t.call('refraction_flow_approve', {
            flow_id: 'delete-order',
            approved_risky_steps: [],
            confirmation: { token: first.data.confirmation_token, user_said: 'no more deleting' },
          });
        });
      app.reset();
      const blocked = only(await run(t, { flow_ids: ['delete-order'] }), 'delete-order');
      expect(blocked).toMatchObject({ class: 'guardrail_blocked' });
      expect(ledger().filter((l) => l.startsWith('DELETE'))).toEqual([]);
      await t.close();
    },
    T,
  );

  it(
    'an older generated spec is regenerated before it runs',
    async () => {
      fresh('safe');
      const spec = join(PROJECT, 'tests/refraction/drift-flow.spec.ts');
      await writeFile(
        spec,
        "import { test } from '@playwright/test';\ntest('old', async () => { throw new Error('old shape'); });\n",
      );
      const t = await connect();
      expect(only(await run(t, { flow_ids: ['drift-flow'] }), 'drift-flow').class).toBe('passed');
      const text = await readFile(spec, 'utf8');
      expect(text).toContain('// refraction-gen: 2');
      expect(text).not.toContain('old shape');
      await t.close();
    },
    T,
  );

  it(
    'unknown: a recording that produces a broken spec is not guessed at',
    async () => {
      const flow = approveFlow(
        saveFlow(
          undefined,
          FlowSaveInputSchema.parse({
            id: 'broken-spec',
            name: 'Broken',
            persona: 'admin',
            steps: [{ id: 's1', do: 'Do it' }],
          }),
        ).file,
        { via: 'chat', user_said: 'yes' },
      );
      await writeFlow(PROJECT, recordFinished(flow, true));
      await mkdir(join(PROJECT, '.refraction/recordings'), { recursive: true });
      await writeFile(
        join(PROJECT, '.refraction/recordings/broken-spec.json'),
        JSON.stringify({
          version: 1,
          flow: {
            id: 'broken-spec',
            name: 'Broken',
            persona: 'admin',
            kind: 'flow',
            steps: [{ id: 's1', do: 'Do it', expect: [] }],
          },
          flow_hash: 'v1:sha256:x',
          risky_actions: [],
          base_url: app.url,
          test_id_attribute: 'data-testid',
          recorded_at: '2026-11-25T00:00:00.000Z',
          entries: [{ type: 'action', step_id: 's1', action: 'click', locator: 'getByRole(' }],
        }),
      );
      const t = await connect();
      const f = only(await run(t, { flow_ids: ['broken-spec'] }), 'broken-spec');
      expect(f.class).toBe('unknown');
      expect(f.next_step).toMatch(/do not guess/i);
      await rm(join(PROJECT, '.refraction/recordings/broken-spec.json'));
      await rm(join(PROJECT, '.refraction/flows/broken-spec.yaml'));
      await rm(join(PROJECT, 'tests/refraction/broken-spec.spec.ts'), { force: true });
      await t.close();
    },
    T,
  );

  it(
    'env: the dev server is down, so nothing is run and every flow says so',
    async () => {
      const t = await connect();
      await app.close();
      const r = await run(t, { flow_ids: ['drift-flow'] });
      expect(r.preflight).toMatchObject({ ok: false });
      expect(only(r, 'drift-flow')).toMatchObject({ class: 'env' });
      expect(only(r, 'drift-flow').reason).toMatch(/dev server is not reachable/);
      // Playwright never started: there is no report in the run folder.
      expect(existsSync(join(PROJECT, r.run_dir, 'playwright.json'))).toBe(false);
      await t.close();
    },
    T,
  );
});
