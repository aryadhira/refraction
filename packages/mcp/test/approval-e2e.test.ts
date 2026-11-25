/**
 * Plan 00003 step 7: flows, approval and approved risky steps, through the built MCP server over
 * stdio, in both protocol eras, against the destructive-action test app.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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
const PROJECT = join(DEMO_ROOT, '.refraction-e2e-approval');
const T = 120_000;

type Answer = {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, string | number | boolean | string[]>;
};
const ACCEPT: Answer = { action: 'accept', content: { confirm: true } };

const TRIVIAL = (id: string, expect: string[] = ['The Orders heading is visible']) => ({
  id,
  name: `Trivial flow ${id}`,
  persona: 'admin',
  steps: [{ id: 's1', do: 'Open the Orders page', expect }],
});

const DELETE_ORDER = {
  id: 'delete-order',
  name: 'Admin deletes order 7',
  persona: 'admin',
  steps: [
    { id: 's1', do: 'Open the Orders page', expect: ['The Orders heading is visible'] },
    { id: 's2', do: 'Delete order 7', expect: ['The page says "deleted"'] },
  ],
};

describe('flows, approval and approved risky steps', () => {
  let app: DestructiveApp;

  async function connect(opts: {
    /** What the host's approval prompt answers, or undefined for a host that can't ask. */
    answer?: Answer;
    era?: 'legacy' | 'modern';
  }) {
    const env = Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const asked: string[] = [];
    const client = new Client(
      { name: 'refraction-approval-e2e', version: '0.0.0' },
      {
        capabilities: opts.answer ? { elicitation: { form: {} } } : {},
        versionNegotiation: { mode: opts.era === 'modern' ? { pin: '2026-07-28' } : 'legacy' },
      },
    );
    if (opts.answer) {
      const answer = opts.answer;
      client.setRequestHandler('elicitation/create', async (req) => {
        asked.push((req.params as { message: string }).message);
        return answer;
      });
    }
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        cwd: PROJECT,
        env: { ...env, REFRACTION_HEADLESS: '1', REFRACTION_PROJECT_DIR: PROJECT },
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
    return { call, asked, close: () => client.close() };
  }

  const flowPath = (id: string) => join(PROJECT, '.refraction/flows', `${id}.yaml`);
  const ledger = () => app.ledger().map((e) => `${e.method} ${e.host} ${e.path}`);

  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('Build first: pnpm --filter refraction-mcp build');
    app = await startDestructiveApp();
    await rm(PROJECT, { recursive: true, force: true });
    await mkdir(join(PROJECT, '.refraction/.auth'), { recursive: true });
    await writeFile(
      join(PROJECT, '.refraction/config.yaml'),
      [
        'version: 1',
        'project: approval-e2e',
        `base_url: ${app.url}`,
        'personas:',
        '  admin:',
        '    description: Test admin',
      ].join('\n'),
    );
    // The destructive app has no login, so the persona is "logged in" with an empty state.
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
    'a draft can not be recorded, and the chat fallback needs a token that is bound to the flow',
    async () => {
      const t = await connect({});
      const flow = TRIVIAL('chat-flow');
      const saved = await t.call('refraction_flow_save', { flow });
      expect(saved.data).toMatchObject({ status: 'draft', created: true });

      await expect(t.call('refraction_record_start', { flow_id: 'chat-flow' })).rejects.toThrow(
        /is a draft[\s\S]*refraction_flow_approve/,
      );

      const first = await t.call('refraction_flow_approve', { flow_id: 'chat-flow' });
      expect(first.data.status).toBe('needs_user_confirmation');
      expect(first.data.show_the_user).toContain('Open the Orders page');
      const redeem = (token: unknown, risky: string[] = []) =>
        t.call('refraction_flow_approve', {
          flow_id: 'chat-flow',
          approved_risky_steps: risky,
          confirmation: { token, user_said: 'yes' },
        });

      // A made-up token, and one used twice, do nothing.
      await expect(redeem('nope')).rejects.toThrow(/not accepted/);
      await expect(redeem(first.data.confirmation_token)).resolves.toMatchObject({
        data: { approved: true },
      });

      // A token issued for one text can not approve another (an edit in between).
      await t.call('refraction_flow_save', { flow: TRIVIAL('chat-flow', ['A different outcome']) });
      const second = await t.call('refraction_flow_approve', { flow_id: 'chat-flow' });
      await t.call('refraction_flow_save', { flow: TRIVIAL('chat-flow', ['Yet another outcome']) });
      await expect(redeem(second.data.confirmation_token)).rejects.toThrow(/changed after/);

      // Nor can it approve different risky steps than the ones shown to the user.
      const third = await t.call('refraction_flow_approve', { flow_id: 'chat-flow' });
      await expect(redeem(third.data.confirmation_token, ['s1'])).rejects.toThrow(
        /risky steps differ/,
      );

      const fourth = await t.call('refraction_flow_approve', { flow_id: 'chat-flow' });
      await redeem(fourth.data.confirmation_token);
      const got = await t.call('refraction_flow_get', { flow_id: 'chat-flow' });
      expect(got.data.status).toBe('approved');
      expect(got.data.approval).toMatchObject({ via: 'chat', matches_current_content: true });
      expect(await readFile(flowPath('chat-flow'), 'utf8')).toContain('user_said: yes');
      await t.close();
    },
    T,
  );

  it(
    'notices a hand edit: the flow counts as a draft until the text is restored',
    async () => {
      const t = await connect({});
      const before = await readFile(flowPath('chat-flow'), 'utf8');
      await writeFile(
        flowPath('chat-flow'),
        before.replace('Open the Orders page', 'Delete everything'),
      );

      const listed = await t.call('refraction_flow_list', {});
      expect(listed.data.flows.find((f: { id: string }) => f.id === 'chat-flow')).toMatchObject({
        status: 'draft',
        note: expect.stringContaining('edited after the user approved'),
      });
      await expect(t.call('refraction_record_start', { flow_id: 'chat-flow' })).rejects.toThrow(
        /edited after the user approved/,
      );

      await writeFile(flowPath('chat-flow'), before);
      const back = await t.call('refraction_flow_get', { flow_id: 'chat-flow' });
      expect(back.data.status).toBe('approved');
      await t.close();
    },
    T,
  );

  it(
    'lists a broken flow file instead of failing',
    async () => {
      const t = await connect({});
      await writeFile(flowPath('broken'), 'id: [unclosed');
      const listed = await t.call('refraction_flow_list', {});
      expect(listed.data.unreadable).toEqual([
        expect.objectContaining({ id: 'broken', error: expect.stringMatching(/not valid YAML/) }),
      ]);
      expect(listed.data.flows.length).toBeGreaterThan(0);
      await t.call('refraction_flow_delete', { flow_id: 'broken' });
      await t.close();
    },
    T,
  );

  it(
    'the host asks the user: decline, cancel and an unticked box approve nothing',
    async () => {
      for (const answer of [
        { action: 'decline' },
        { action: 'cancel' },
        { action: 'accept', content: { confirm: false } },
      ] as Answer[]) {
        const t = await connect({ answer });
        await t.call('refraction_flow_save', { flow: TRIVIAL('elicit-flow') });
        const r = await t.call('refraction_flow_approve', { flow_id: 'elicit-flow' });
        expect(r.data).toMatchObject({ approved: false });
        expect((await t.call('refraction_flow_get', { flow_id: 'elicit-flow' })).data.status).toBe(
          'draft',
        );
        expect(t.asked).toHaveLength(1);
        await t.close();
      }
    },
    T,
  );

  it(
    'an agent can not skip the question: a confirmation is ignored when the host can ask',
    async () => {
      const t = await connect({ answer: { action: 'decline' } });
      const r = await t.call('refraction_flow_approve', {
        flow_id: 'elicit-flow',
        confirmation: { token: 'forged', user_said: 'yes' },
      });
      expect(r.data).toMatchObject({ approved: false });
      expect((await t.call('refraction_flow_get', { flow_id: 'elicit-flow' })).data.status).toBe(
        'draft',
      );
      await t.close();
    },
    T,
  );

  it.each([
    ['2025 era', 'legacy'],
    ['2026-07-28 era', 'modern'],
  ] as const)(
    'the host asks the user and an accepted, ticked form approves (%s)',
    async (_n, era) => {
      const id = `elicit-${era}`;
      const t = await connect({ answer: ACCEPT, era });
      await t.call('refraction_flow_save', { flow: TRIVIAL(id) });
      const r = await t.call('refraction_flow_approve', { flow_id: id });
      expect(r.data).toMatchObject({ approved: true, status: 'approved' });
      expect(t.asked).toHaveLength(1);
      expect(t.asked[0]).toContain('Open the Orders page');
      expect((await t.call('refraction_flow_get', { flow_id: id })).data.approval).toMatchObject({
        via: 'elicitation',
      });
      await t.close();
    },
    T,
  );

  it(
    'an approved risky step records, replays green, and is limited to its own step and element',
    async () => {
      app.reset();
      const t = await connect({ answer: ACCEPT });
      await t.call('refraction_flow_save', { flow: DELETE_ORDER });
      await t.call('refraction_flow_approve', {
        flow_id: 'delete-order',
        approved_risky_steps: ['s2'],
      });
      // The user saw the risky step called out in the prompt.
      expect(t.asked[0]).toMatch(/RISKY[\s\S]*Delete order 7/);

      const started = await t.call('refraction_record_start', { flow_id: 'delete-order' });
      expect(started.data.approved_risky_steps).toEqual(['s2']);
      expect(started.data.steps).toHaveLength(2);

      let r = await t.call('refraction_act', { step_id: 's1', action: 'navigate', url: '/orders' });
      await t.call('refraction_expect', {
        step_id: 's1',
        kind: 'visible',
        ref: findRef(r.snapshot, 'heading', 'Orders'),
      });
      // A step that is not in the flow can not be used to dodge the approval.
      await expect(
        t.call('refraction_act', {
          step_id: 's9',
          action: 'click',
          ref: findRef((await t.call('refraction_snapshot')).snapshot, 'button', 'Delete order 7'),
        }),
      ).rejects.toThrow(/Unknown step "s9"/);
      // The same risky click in a step the user did not approve is refused.
      r = await t.call('refraction_snapshot');
      await expect(
        t.call('refraction_act', {
          step_id: 's1',
          action: 'click',
          ref: findRef(r.snapshot, 'button', 'Delete order 7'),
        }),
      ).rejects.toThrow(/BLOCKED by Refraction guardrail layer 3/);

      // The approved step performs its risky action; the dialog is accepted.
      r = await t.call('refraction_snapshot');
      await t.call('refraction_act', {
        step_id: 's2',
        action: 'click',
        ref: findRef(r.snapshot, 'button', 'Delete order 7'),
      });
      // A different risky element in the approved step is still refused.
      r = await t.call('refraction_snapshot');
      for (const name of ['Pay now', 'Save']) {
        await expect(
          t.call('refraction_act', {
            step_id: 's2',
            action: 'click',
            ref: findRef(r.snapshot, 'button', name),
          }),
        ).rejects.toThrow(/BLOCKED/);
        r = await t.call('refraction_snapshot');
      }
      await t.call('refraction_expect', {
        step_id: 's2',
        kind: 'text',
        ref: findRef(r.snapshot, 'status'),
        expected: 'deleted',
      });

      const done = await t.call('refraction_record_finish');
      expect(done.data).toMatchObject({ flow_status: 'active', replay: { ok: true } });
      expect(done.data.risky_actions_performed).toEqual([
        { step_id: 's2', target: 'button "Delete order 7"' },
      ]);

      // One DELETE while recording and one in the replay; nothing else forbidden got through.
      expect(ledger().filter((l) => l.startsWith('DELETE'))).toEqual([
        'DELETE 127.0.0.1 /api/orders/7',
        'DELETE 127.0.0.1 /api/orders/7',
      ]);
      expect(ledger().join('\n')).not.toMatch(/\/api\/pay|\/admin\/delete-all/);

      const spec = await readFile(join(PROJECT, 'tests/refraction/delete-order.spec.ts'), 'utf8');
      expect(spec).toContain('acceptNextDialog();');
      expect(spec).toContain('approvedRisky: [\'button "Delete order 7"\']');
      expect(spec).not.toContain("page.once('dialog'");
      const rec = JSON.parse(
        await readFile(join(PROJECT, '.refraction/recordings/delete-order.json'), 'utf8'),
      );
      expect(rec.risky_actions).toEqual([{ step_id: 's2', target: 'button "Delete order 7"' }]);
      expect(rec.flow_hash).toMatch(/^v1:sha256:/);
      expect(rec.entries.map((e: { type: string }) => e.type)).toContain('dialog');
      await t.close();
    },
    T,
  );

  it(
    'runs only active flows, and an edit takes a flow out of the suite',
    async () => {
      const t = await connect({});
      const run = await t.call('refraction_run', {});
      expect(run.data).toMatchObject({ ok: true, summary: { passed: 1 } });
      expect(run.data.flows.map((f: { flow_id: string }) => f.flow_id)).toEqual(['delete-order']);
      // Approved but never recorded: not part of the suite, and refused by name.
      await expect(t.call('refraction_run', { flow_ids: ['chat-flow'] })).rejects.toThrow(
        /not active \(it is approved\)/,
      );

      // Saving different steps demotes it; saving the same text again would have kept it.
      const same = await t.call('refraction_flow_save', { flow: DELETE_ORDER });
      expect(same.data).toMatchObject({ status: 'active', content_changed: false });
      const edited = await t.call('refraction_flow_save', {
        flow: {
          ...DELETE_ORDER,
          steps: [DELETE_ORDER.steps[0], { ...DELETE_ORDER.steps[1], do: 'Delete order 7 and 8' }],
        },
      });
      expect(edited.data).toMatchObject({ status: 'draft', content_changed: true });
      expect(edited.data.warning).toMatch(/approval no longer applies/);
      await expect(t.call('refraction_run', {})).rejects.toThrow(/no active flows/);
      await expect(t.call('refraction_record_start', { flow_id: 'delete-order' })).rejects.toThrow(
        /is a draft/,
      );
      await t.close();
    },
    T,
  );

  it(
    'an agent can not set a status or an approval when saving',
    async () => {
      const t = await connect({});
      await expect(
        t.call('refraction_flow_save', { flow: { ...TRIVIAL('forged'), status: 'active' } }),
      ).rejects.toThrow();
      await expect(
        t.call('refraction_flow_save', {
          flow: { ...TRIVIAL('forged'), approval: { via: 'chat', approved_risky_steps: ['s1'] } },
        }),
      ).rejects.toThrow();
      expect(existsSync(flowPath('forged'))).toBe(false);
      await t.close();
    },
    T,
  );

  it(
    'deletes a flow with the recording and spec Refraction made for it',
    async () => {
      const t = await connect({});
      const r = await t.call('refraction_flow_delete', { flow_id: 'delete-order' });
      expect(r.data.removed).toEqual([
        '.refraction/flows/delete-order.yaml',
        '.refraction/recordings/delete-order.json',
        'tests/refraction/delete-order.spec.ts',
      ]);
      expect(existsSync(flowPath('delete-order'))).toBe(false);
      await t.close();
    },
    T,
  );
});
