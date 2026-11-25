import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  approveFlow,
  type Evidence,
  emptySummary,
  type FlowRunResult,
  FlowSaveInputSchema,
  type RunRecord,
  saveFlow,
  writeFlow,
} from '@refraction/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { esc, type ReportInput, renderReport, writeReport } from '../src';

const EVIL = '<script>alert(1)</script>"><img src=x onerror=alert(2)>';

const result = (over: Partial<FlowRunResult> = {}): FlowRunResult => ({
  flow_id: 'f',
  class: 'passed',
  reason: 'All steps passed.',
  guardrail: [],
  duration_ms: 1500,
  attempts: 1,
  evidence: {},
  notes: [],
  ...over,
});

const run = (flows: FlowRunResult[], over: Partial<RunRecord> = {}): RunRecord => {
  const summary = emptySummary();
  for (const f of flows) summary[f.class]++;
  return {
    version: 1,
    run_id: '20261125-100000-ab12',
    trigger: 'run',
    started_at: '2026-11-25T10:00:00.000Z',
    duration_ms: 4200,
    base_url: 'http://localhost:3000',
    preflight: { ok: true },
    playwright_exit_code: 0,
    summary,
    flows,
    global_errors: [],
    ...over,
  };
};

const evidence = (
  flow: string,
  steps: Evidence['steps'],
  over: Partial<Evidence> = {},
): Evidence => ({
  version: 1,
  flow,
  project: 'flows',
  retry: 0,
  steps,
  decisions: [],
  console: [],
  failed_requests: [],
  server_errors: [],
  ...over,
});

const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  run: run([]),
  flows: new Map(),
  evidence: new Map(),
  image: () => undefined,
  runDir: '.refraction/runs/20261125-100000-ab12',
  ...over,
});

describe('renderReport', () => {
  it('escapes text from the app, Playwright and the flow in every place it appears', () => {
    const flow = result({
      flow_id: 'evil',
      name: EVIL,
      persona: EVIL,
      class: 'bug',
      reason: EVIL,
      failing_step: { id: 's1', title: EVIL },
      expected: EVIL,
      received: EVIL,
      guardrail: [{ layer: 3, kind: 'action', outcome: 'blocked', target: EVIL, reason: EVIL }],
      notes: [EVIL],
      evidence: { trace: `results/${EVIL}/trace.zip`, file: 'evidence/evil.attempt0.json' },
    });
    const ev = evidence(
      'evil',
      [{ id: 's1', title: EVIL, status: 'failed', screenshot: 'evidence/evil/s1.jpg' }],
      {
        console: [{ type: EVIL, text: EVIL }],
        failed_requests: [{ url: EVIL, method: EVIL, failure: EVIL }],
      },
    );
    const { html } = renderReport(
      input({
        run: run([flow], {
          base_url: EVIL,
          preflight: { ok: false, error: EVIL },
          reset: { ran: true, ok: false, output_tail: EVIL },
        }),
        projectName: EVIL,
        flows: new Map([['evil', { name: EVIL, steps: [{ id: 's1', do: EVIL, expect: [EVIL] }] }]]),
        evidence: new Map([['evil', ev]]),
        image: () => 'QUJD',
      }),
    );
    // The payload never appears as markup, only as text.
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/<img[^>]*onerror/i);
    // No actual tag carries an event handler (the escaped text may still say the word).
    const tags = html.match(/<[^>]+>/g) ?? [];
    expect(tags.filter((t) => /\bon\w+\s*=/i.test(t))).toEqual([]);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    // The only image is the embedded screenshot, as a data URL.
    const imgs = html.match(/<img [^>]*>/g) ?? [];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain('src="data:image/jpeg;base64,QUJD"');
  });

  it('forbids scripts and network with a Content-Security-Policy and uses no script, link or iframe', () => {
    const { html } = renderReport(input({ run: run([result()]) }));
    expect(html).toContain(
      `content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"`,
    );
    expect(html).not.toMatch(/<(script|link|iframe|object|embed|form)\b/i);
    expect(html).not.toMatch(/https?:\/\/[^\s"'<]*\.(js|css)\b/);
  });

  it('shows the counts, puts what needs attention first, and states each class as a word', () => {
    const flows = [
      result({ flow_id: 'ok', name: 'Fine flow' }),
      result({
        flow_id: 'broken',
        name: 'Broken flow',
        class: 'bug',
        reason: 'The page says something else.',
      }),
      result({
        flow_id: 'stopped',
        name: 'Stopped flow',
        class: 'guardrail_blocked',
        reason: 'A guardrail stopped it.',
      }),
    ];
    const { html } = renderReport(input({ run: run(flows) }));
    expect(html).toContain('1 passed');
    expect(html).toContain('1 bug');
    expect(html).toContain('1 guardrail blocked');
    const order = ['Stopped flow', 'Broken flow', 'Fine flow'].map((n) => html.indexOf(n));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).not.toContain('NaN');
  });

  it('lists the steps in plain language with what each should show, marks the ones not reached', () => {
    const flow = result({
      flow_id: 'f',
      class: 'bug',
      reason: 'r',
      failing_step: { id: 's2', title: 'Save it' },
      expected: '"Saved"',
      received: '"Error"',
    });
    const { html } = renderReport(
      input({
        run: run([flow]),
        flows: new Map([
          [
            'f',
            {
              name: 'Save',
              steps: [
                { id: 's1', do: 'Open the form', expect: ['The form is shown'] },
                { id: 's2', do: 'Save it', expect: ['A message "Saved" appears'] },
                { id: 's3', do: 'Check the list', expect: [] },
              ],
            },
          ],
        ]),
        evidence: new Map([
          [
            'f',
            evidence('f', [
              { id: 's1', title: 'Open the form', status: 'passed' },
              { id: 's2', title: 'Save it', status: 'failed' },
            ]),
          ],
        ]),
      }),
    );
    expect(html).toContain('Failed at step s2:</strong> Save it');
    expect(html).toContain('Expected: &quot;Saved&quot;');
    expect(html).toContain('Received: &quot;Error&quot;');
    expect(html).toContain('expects: The form is shown');
    expect(html).toMatch(/st-passed">passed<\/span>Open the form/);
    expect(html).toMatch(/st-failed">failed<\/span>Save it/);
    expect(html).toMatch(/st-notreached">not reached<\/span>Check the list/);
  });

  it('tells how to open the trace', () => {
    const { html } = renderReport(
      input({ run: run([result({ class: 'bug', evidence: { trace: 'results/f/trace.zip' } })]) }),
    );
    expect(html).toContain(
      'npx playwright show-trace .refraction/runs/20261125-100000-ab12/results/f/trace.zip',
    );
  });

  it('says so when the dev server was not reachable or the reset failed, and when nothing ran', () => {
    expect(
      renderReport(input({ run: run([], { preflight: { ok: false, error: 'ECONNREFUSED' } }) }))
        .html,
    ).toContain('The dev server was not reachable.');
    expect(
      renderReport(
        input({ run: run([result()], { reset: { ran: true, ok: false, output_tail: 'no db' } }) }),
      ).html,
    ).toContain('The reset command failed.');
    expect(renderReport(input({ run: run([]) })).html).toContain('No flow was run.');
  });

  describe('screenshots', () => {
    const steps = [
      { id: 's1', title: 'One', status: 'passed' as const, screenshot: 'evidence/f/s1.jpg' },
      { id: 's2', title: 'Two', status: 'failed' as const, screenshot: 'evidence/f/s2.jpg' },
    ];
    const reads: string[] = [];
    const base = (cls: 'passed' | 'bug', cap?: number, size = 100) => {
      reads.length = 0;
      return renderReport(
        input({
          run: run([
            result({
              flow_id: 'f',
              class: cls,
              failing_step: cls === 'bug' ? { id: 's2', title: 'Two' } : undefined,
            }),
          ]),
          flows: new Map([
            [
              'f',
              {
                name: 'F',
                steps: [
                  { id: 's1', do: 'One', expect: [] },
                  { id: 's2', do: 'Two', expect: [] },
                ],
              },
            ],
          ]),
          evidence: new Map([['f', evidence('f', steps)]]),
          image: (rel) => {
            reads.push(rel);
            return 'A'.repeat(size);
          },
          maxImageBytes: cap,
        }),
      );
    };

    it('embeds none for a flow that passed, and does not even read them', () => {
      const r = base('passed');
      expect(r.imagesEmbedded).toBe(0);
      expect(r.html).not.toContain('data:image');
      expect(reads).toEqual([]);
    });

    it('embeds all of them for a flow that did not pass, with the failing step open', () => {
      const r = base('bug');
      expect(r.imagesEmbedded).toBe(2);
      expect(r.html.match(/<details open>/g)).toHaveLength(1);
      expect(r.html).toMatch(/<details open><summary>Screenshot after step s2/);
    });

    it('under the cap, takes the failing step first and leaves the rest out, and says so', () => {
      const r = base('bug', 150, 100);
      expect(r.imagesEmbedded).toBe(1);
      expect(r.imagesOmitted).toBe(1);
      expect(reads[0]).toBe('evidence/f/s2.jpg');
      expect(r.html).toContain('Screenshot after step s2');
      expect(r.html).not.toContain('Screenshot after step s1');
      expect(r.html).toContain('1 screenshot left out to keep this file small');
      expect(r.html).toContain('size-limited');
    });
  });

  it('esc handles the five characters that matter', () => {
    expect(esc(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(esc(5)).toBe('5');
  });
});

describe('writeReport', () => {
  let dir: string;
  const id = '20261125-100000-ab12';
  const runDir = () => join(dir, '.refraction/runs', id);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-report-'));
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      'version: 1\nproject: demo-shop\nbase_url: http://localhost:3000\npersonas:\n  admin: {}\n',
    );
    const flow = approveFlow(
      saveFlow(
        undefined,
        FlowSaveInputSchema.parse({
          id: 'checkout-flow',
          name: 'Customer buys a book',
          persona: 'admin',
          steps: [
            { id: 's1', do: 'Open the shop', expect: ['The shop is shown'] },
            { id: 's2', do: 'Buy it', expect: [] },
          ],
        }),
      ).file,
      { via: 'chat', user_said: 'yes' },
    );
    await writeFlow(dir, flow);
    await mkdir(join(runDir(), 'evidence/checkout-flow'), { recursive: true });
    await writeFile(
      join(runDir(), 'evidence/checkout-flow/s1.attempt0.jpg'),
      Buffer.from('JPEGDATA-1'),
    );
    await writeFile(
      join(runDir(), 'evidence/checkout-flow/s2.attempt0.jpg'),
      Buffer.from('JPEGDATA-2'),
    );
    await writeFile(join(dir, 'secret.txt'), 'TOP-SECRET');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const store = async (screens: [string, string]) => {
    await writeFile(
      join(runDir(), 'evidence/checkout-flow.attempt0.json'),
      JSON.stringify(
        evidence('checkout-flow', [
          { id: 's1', title: 'Open the shop', status: 'passed', screenshot: screens[0] },
          { id: 's2', title: 'Buy it', status: 'failed', screenshot: screens[1] },
        ]),
      ),
    );
    await writeFile(
      join(runDir(), 'run.json'),
      JSON.stringify(
        run([
          result({
            flow_id: 'checkout-flow',
            class: 'bug',
            reason: 'An expectation failed in step s2.',
            failing_step: { id: 's2', title: 'Buy it' },
            evidence: { file: 'evidence/checkout-flow.attempt0.json' },
          }),
        ]),
      ),
    );
  };

  it('writes report.html in the run folder with the project, the flow in plain language and the screenshots', async () => {
    await store([
      'evidence/checkout-flow/s1.attempt0.jpg',
      'evidence/checkout-flow/s2.attempt0.jpg',
    ]);
    const out = await writeReport(dir, id);
    expect(out).toMatchObject({
      path: `.refraction/runs/${id}/report.html`,
      imagesEmbedded: 2,
      imagesOmitted: 0,
    });
    const html = await readFile(join(dir, out.path), 'utf8');
    expect(out.bytes).toBe(Buffer.byteLength(html));
    expect(html).toContain('Refraction: demo-shop');
    expect(html).toContain('Customer buys a book');
    expect(html).toContain('expects: The shop is shown');
    expect(html).toContain(Buffer.from('JPEGDATA-2').toString('base64'));
  });

  it('never reads a screenshot outside the run folder, even if the evidence file says so', async () => {
    await store(['../../../secret.txt', '/etc/hosts']);
    const out = await writeReport(dir, id);
    expect(out.imagesEmbedded).toBe(0);
    const html = await readFile(join(dir, out.path), 'utf8');
    expect(html).not.toContain(Buffer.from('TOP-SECRET').toString('base64'));
  });

  it('writes a report even when a flow file or an evidence file is gone', async () => {
    await store([
      'evidence/checkout-flow/s1.attempt0.jpg',
      'evidence/checkout-flow/s2.attempt0.jpg',
    ]);
    await rm(join(dir, '.refraction/flows'), { recursive: true });
    await rm(join(runDir(), 'evidence/checkout-flow.attempt0.json'));
    const out = await writeReport(dir, id);
    const html = await readFile(join(dir, out.path), 'utf8');
    expect(html).toContain('checkout-flow');
    expect(html).toContain('An expectation failed in step s2.');
  });
});
