import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Evidence } from '@refraction/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Attempt,
  classifyRun,
  evidencePath,
  flowIdFromFile,
  type JsonReport,
  newRunId,
  parseReport,
  preflight,
  type RunOutcome,
  readEvidence,
  type TestOutcome,
} from '../src';

describe('parseReport', () => {
  const report = {
    suites: [
      {
        specs: [
          {
            title: 'Admin logs in',
            file: '_login.admin.setup.ts',
            tests: [
              {
                projectName: 'setup',
                status: 'expected',
                results: [{ status: 'passed', retry: 0, duration: 1200, steps: [] }],
              },
            ],
          },
        ],
        suites: [
          {
            specs: [
              {
                title: 'Admin deletes order 7',
                file: 'delete-order.spec.ts',
                tests: [
                  {
                    projectName: 'flows',
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        retry: 0,
                        duration: 900,
                        error: {
                          message:
                            '\u001b[31mError: expect(locator).toBeVisible() failed\u001b[39m',
                        },
                        steps: [
                          { title: 'Before Hooks' },
                          { title: 's1: Open the Orders page' },
                          {
                            title: 's2: Delete order 7',
                            error: { message: 'Error: expect(locator).toBeVisible() failed' },
                          },
                        ],
                        attachments: [
                          { name: 'screenshot', path: '/x/s.png' },
                          { name: 'trace', path: '/runs/r1/results/trace.zip' },
                        ],
                      },
                      { status: 'failed', retry: 1, duration: 800, steps: [] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    errors: [{ message: '\u001b[31mconfig failed\u001b[39m' }],
  };

  it('reads tests with their attempts, steps and trace, and strips colour codes', () => {
    const { tests, globalErrors } = parseReport(report as unknown as JsonReport);
    expect(globalErrors).toEqual(['config failed']);
    expect(tests.map((t) => [t.flowId, t.project, t.status])).toEqual([
      ['_login.admin', 'setup', 'passed'],
      ['delete-order', 'flows', 'failed'],
    ]);
    const flow = tests[1];
    expect(flow?.attempts).toHaveLength(2);
    expect(flow?.attempts[0]).toMatchObject({
      retry: 0,
      durationMs: 900,
      error: 'Error: expect(locator).toBeVisible() failed',
      trace: '/runs/r1/results/trace.zip',
    });
    expect(flow?.attempts[0]?.steps.map((s) => [s.title, s.error !== undefined])).toEqual([
      ['Before Hooks', false],
      ['s1: Open the Orders page', false],
      ['s2: Delete order 7', true],
    ]);
  });

  it('reads flow ids from spec and setup file names, with or without a folder', () => {
    expect(flowIdFromFile('delete-order.spec.ts')).toBe('delete-order');
    expect(flowIdFromFile('tests/refraction/create-invoice.spec.ts')).toBe('create-invoice');
    expect(flowIdFromFile('_login.admin.setup.ts')).toBe('_login.admin');
    expect(flowIdFromFile('C:\\p\\x.spec.ts')).toBe('x');
  });

  it('maps flaky and skipped, and copes with an empty report', () => {
    const r = parseReport({
      suites: [
        {
          specs: [
            {
              title: 'a',
              file: 'a.spec.ts',
              tests: [{ projectName: 'flows', status: 'flaky', results: [] }],
            },
            {
              title: 'b',
              file: 'b.spec.ts',
              tests: [{ projectName: 'flows', status: 'skipped', results: [] }],
            },
          ],
        },
      ],
    });
    expect(r.tests.map((t) => t.status)).toEqual(['flaky', 'skipped']);
    expect(parseReport({})).toEqual({ tests: [], globalErrors: [] });
  });
});

describe('preflight', () => {
  let server: Server | undefined;
  afterEach(async () => {
    const open = server;
    server = undefined;
    if (!open) return;
    open.closeAllConnections();
    await new Promise<void>((resolve) => open.close(() => resolve()));
  });

  const listen = async (handler: Parameters<typeof createServer>[1]): Promise<string> => {
    const created = createServer(handler);
    server = created;
    await new Promise<void>((resolve) => created.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(created.address() as AddressInfo).port}`;
  };

  it.each([200, 404, 500])('a server that answers %i is reachable', async (status) => {
    const url = await listen((_req, res) => {
      res.statusCode = status;
      res.end();
    });
    expect(await preflight(url)).toEqual({ ok: true });
  });

  it('a port nobody listens on is not reachable, and says why', async () => {
    const url = await listen((_r, res) => res.end());
    await new Promise<void>((r) => server?.close(() => r()));
    server = undefined;
    const result = await preflight(url);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/did not answer.*ECONNREFUSED/);
  });

  it('a server that never answers times out', async () => {
    const url = await listen(() => {});
    const result = await preflight(url, 300);
    expect(result).toMatchObject({ ok: false });
    expect(result.error).toMatch(/no answer from .* within 0\.3 seconds/);
  });
});

describe('evidence and run ids', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-run-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const evidence: Evidence = {
    version: 1,
    flow: 'f',
    project: 'flows',
    retry: 0,
    steps: [
      { id: 's1', title: 'Open', status: 'passed', screenshot: 'evidence/f/s1.attempt0.jpg' },
    ],
    decisions: [],
    console: [],
    failed_requests: [],
    server_errors: [],
  };

  it('reads the evidence file of one attempt, and tolerates a missing or broken one', async () => {
    await mkdir(join(dir, 'evidence'), { recursive: true });
    await writeFile(evidencePath(dir, 'f', 0), JSON.stringify(evidence));
    await writeFile(evidencePath(dir, 'f', 1), '{ not json');
    await writeFile(evidencePath(dir, 'f', 2), JSON.stringify({ version: 2 }));
    expect(await readEvidence(dir, 'f', 0)).toEqual(evidence);
    expect(await readEvidence(dir, 'f', 1)).toBeUndefined();
    expect(await readEvidence(dir, 'f', 2)).toBeUndefined();
    expect(await readEvidence(dir, 'f', 3)).toBeUndefined();
  });

  it('run ids sort by time and stay unique within a second', () => {
    const at = new Date('2026-11-25T10:05:09Z');
    const a = newRunId(at);
    expect(a).toMatch(/^20261125-100509-[0-9a-f]{4}$/);
    expect(newRunId(new Date('2026-11-25T10:05:10Z')) > a.slice(0, 15)).toBe(true);
    expect(new Set(Array.from({ length: 20 }, () => newRunId(at))).size).toBeGreaterThan(15);
  });
});

describe('classifyRun', () => {
  const attempt = (over: Partial<Attempt> = {}): Attempt => ({
    status: 'passed',
    retry: 0,
    durationMs: 100,
    steps: [],
    ...over,
  });
  const test = (flowId: string, over: Partial<TestOutcome> = {}): TestOutcome => ({
    flowId,
    project: 'flows',
    title: flowId,
    status: 'passed',
    attempts: [attempt()],
    ...over,
  });
  const run = (tests: TestOutcome[], over: Partial<RunOutcome> = {}): RunOutcome => ({
    runId: 'r1',
    runDir: '/p/.refraction/runs/r1',
    startedAt: '2026-11-25T10:00:00.000Z',
    durationMs: 1,
    preflight: { ok: true },
    exitCode: 0,
    tests,
    globalErrors: [],
    stderr: '',
    ...over,
  });
  const meta = [
    { id: '_login.admin', persona: 'admin', kind: 'login' as const, name: 'Admin logs in' },
    { id: 'a', persona: 'admin', name: 'Flow A' },
    { id: 'b', persona: 'admin', name: 'Flow B' },
  ];
  const failedStep = (error: string) => ({
    status: 'failed' as const,
    error,
    steps: [{ title: 's1: Check the page', error }],
  });

  it('summarizes by class and keeps names and personas', () => {
    const out = classifyRun(
      run([
        test('_login.admin', { project: 'setup' }),
        test('a'),
        test('b', {
          status: 'failed',
          attempts: [
            attempt({
              ...failedStep(
                'Error: expect(locator).toHaveText(expected) failed\nExpected: "x"\nReceived: "y"',
              ),
            }),
          ],
        }),
      ]),
      meta,
    );
    expect(out.summary).toMatchObject({ passed: 2, bug: 1, env: 0 });
    const b = out.flows.find((f) => f.flow_id === 'b');
    expect(b).toMatchObject({
      class: 'bug',
      name: 'Flow B',
      persona: 'admin',
      expected: '"x"',
      received: '"y"',
      failing_step: { id: 's1' },
    });
  });

  it('points at the trace and at the screenshot of the failing step, relative to the run folder', () => {
    const ev: Evidence = {
      version: 1,
      flow: 'b',
      project: 'flows',
      retry: 0,
      steps: [
        {
          id: 's1',
          title: 'Check the page',
          status: 'failed',
          screenshot: 'evidence/b/s1.attempt0.jpg',
        },
      ],
      decisions: [],
      console: [],
      failed_requests: [],
      server_errors: [],
    };
    const out = classifyRun(
      run([
        test('b', {
          status: 'failed',
          attempts: [
            attempt({
              ...failedStep('Error: expect(locator).toBeVisible() failed'),
              trace: '/p/.refraction/runs/r1/results/b/trace.zip',
              evidence: ev,
            }),
          ],
        }),
      ]),
      meta,
    );
    expect(out.flows.find((f) => f.flow_id === 'b')?.evidence).toEqual({
      file: 'evidence/b.attempt0.json',
      screenshot: 'evidence/b/s1.attempt0.jpg',
      trace: 'results/b/trace.zip',
    });
  });

  it('a dead dev server makes every flow env, without any test result', () => {
    const out = classifyRun(
      run([], {
        preflight: { ok: false, error: 'http://localhost:3000 did not answer (ECONNREFUSED)' },
      }),
      meta,
    );
    expect(out.flows.map((f) => f.class)).toEqual(['env', 'env', 'env']);
    expect(out.summary.env).toBe(3);
    expect(out.flows[0]?.reason).toMatch(/dev server is not reachable/);
  });

  it('a failed login makes the skipped flows env and the login itself its own result', () => {
    const out = classifyRun(
      run([
        test('_login.admin', {
          project: 'setup',
          status: 'failed',
          attempts: [
            attempt(
              failedStep('Error: Missing secret: set REFRACTION_ADMIN_PASSWORD in .env.refraction'),
            ),
          ],
        }),
        test('a', { status: 'skipped', attempts: [attempt({ status: 'skipped' })] }),
        test('b', { status: 'skipped', attempts: [attempt({ status: 'skipped' })] }),
      ]),
      meta,
    );
    expect(out.flows.map((f) => [f.flow_id, f.class])).toEqual([
      ['_login.admin', 'env'],
      ['a', 'env'],
      ['b', 'env'],
    ]);
    expect(out.flows[1]?.reason).toMatch(/login for persona "admin" failed/);
  });

  it('a flow that Playwright did not report is unknown, with the global error as the reason', () => {
    const out = classifyRun(
      run([test('a')], { globalErrors: ['Error: config exploded\n  at x'] }),
      meta,
    );
    const b = out.flows.find((f) => f.flow_id === 'b');
    expect(b).toMatchObject({ class: 'unknown' });
    expect(b?.reason).toContain('config exploded');
  });

  it('reports what was blocked or dismissed without failing the flow', () => {
    const ev: Evidence = {
      version: 1,
      flow: 'a',
      project: 'flows',
      retry: 0,
      steps: [],
      decisions: [
        {
          layer: 2,
          kind: 'request',
          outcome: 'blocked',
          target: 'POST https://x.example/hook',
          reason: 'unknown host',
          step_id: 's1',
        },
        {
          layer: 4,
          kind: 'dialog',
          outcome: 'dismissed',
          target: 'confirm: Sure?',
          reason: 'dialogs are dismissed',
        },
        {
          layer: 4,
          kind: 'dialog',
          outcome: 'allowed',
          target: 'confirm: Delete?',
          reason: 'accepted',
        },
      ],
      console: [],
      failed_requests: [],
      server_errors: [],
    };
    const out = classifyRun(run([test('a', { attempts: [attempt({ evidence: ev })] })]), meta);
    expect(out.flows.find((f) => f.flow_id === 'a')).toMatchObject({ class: 'passed' });
    expect(out.flows.find((f) => f.flow_id === 'a')?.notes).toEqual([
      'blocked: POST https://x.example/hook (unknown host)',
      'dismissed: confirm: Sure? (dialogs are dismissed)',
    ]);
  });

  it('counts the attempts and adds up the time', () => {
    const out = classifyRun(
      run([
        test('a', {
          status: 'flaky',
          attempts: [
            attempt({ status: 'failed', durationMs: 300, retry: 0 }),
            attempt({ durationMs: 200, retry: 1 }),
          ],
        }),
      ]),
      meta,
    );
    expect(out.flows.find((f) => f.flow_id === 'a')).toMatchObject({
      class: 'flaky',
      attempts: 2,
      duration_ms: 500,
    });
  });
});

describe('findProjectPackage', () => {
  it('finds the project’s own install walking up, and nothing that NODE_PATH would add', async () => {
    const { findProjectPackage } = await import('../src');
    const root = await mkdtemp(join(tmpdir(), 'refraction-pkg-'));
    const app = join(root, 'apps', 'web');
    await mkdir(join(root, 'node_modules', '@playwright', 'test'), { recursive: true });
    await writeFile(
      join(root, 'node_modules', '@playwright', 'test', 'package.json'),
      '{"version":"1.50.0"}',
    );
    await mkdir(app, { recursive: true });
    expect(findProjectPackage(app, '@playwright/test')).toBe(
      join(root, 'node_modules', '@playwright', 'test', 'package.json'),
    );
    const empty = await mkdtemp(join(tmpdir(), 'refraction-pkg-empty-'));
    const saved = process.env.NODE_PATH;
    process.env.NODE_PATH = join(root, 'node_modules');
    try {
      expect(findProjectPackage(empty, '@playwright/test')).toBeUndefined();
    } finally {
      if (saved === undefined) delete process.env.NODE_PATH;
      else process.env.NODE_PATH = saved;
    }
    await rm(root, { recursive: true, force: true });
    await rm(empty, { recursive: true, force: true });
  });
});
