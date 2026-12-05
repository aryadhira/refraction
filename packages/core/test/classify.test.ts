import { describe, expect, it } from 'vitest';
import {
  type AttemptInput,
  type ClassifyInput,
  classifyTest,
  type Evidence,
  emptySummary,
  expectedReceived,
  FlowRunResultSchema,
  parseStepTitle,
  RunRecordSchema,
  stripAnsi,
} from '../src';

// Messages as Playwright 1.65 printed them in real runs (analysis 00005, §3.1).
const MSG = {
  expectMissing: `Error: expect(locator).toBeVisible() failed

Locator: getByRole('heading', { name: 'Goodbye' })
Expected: visible
Timeout: 800ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('heading', { name: 'Goodbye' }) with timeout 800ms
  - waiting for getByRole('heading', { name: 'Goodbye' })
`,
  expectValue: `Error: expect(locator).toHaveText(expected) failed

Locator:  getByRole('heading')
Expected: "World"
Received: "Hello"
`,
  actionMissing: `TimeoutError: locator.click: Timeout 800ms exceeded.
Call log:
  - waiting for getByRole('button', { name: 'Go' })
`,
  strict: `Error: locator.click: Error: strict mode violation: getByRole('button', { name: 'Go' }) resolved to 2 elements:
    1) <button>Go</button> aka getByRole('button', { name: 'Go' }).first()
    2) <button>Go</button> aka getByRole('button', { name: 'Go' }).nth(1)

Call log:
  - waiting for getByRole('button', { name: 'Go' })
`,
  overlay: `TimeoutError: locator.click: Timeout 800ms exceeded.
Call log:
  - waiting for getByRole('button', { name: 'Save' })
  -   locator resolved to <button>Save</button>
  - attempting click action
  -   waiting for element to be visible, enabled and stable
  -   element is visible, enabled and stable
  -   <div class="modal"></div> intercepts pointer events
  - retrying click action
`,
  refused:
    'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/orders\nCall log:\n  - navigating to "http://localhost:3000/orders"',
  secret: 'Error: Missing secret: set REFRACTION_ADMIN_PASSWORD in .env.refraction',
  typeError: "TypeError: Cannot read properties of undefined (reading 'x')",
  coloured:
    '\u001b[31mError: expect(locator).toBeVisible() failed\u001b[39m\n\nExpected: visible\nError: element(s) not found',
};

const evidence = (over: Partial<Evidence> = {}): Evidence => ({
  version: 1,
  flow: 'f',
  project: 'flows',
  retry: 0,
  steps: [],
  decisions: [],
  console: [],
  failed_requests: [],
  server_errors: [],
  ...over,
});

/** A failed test whose step `s2` failed with `error`. */
const failed = (
  error: string,
  over: Partial<ClassifyInput> = {},
  ev?: Evidence,
): ClassifyInput => ({
  project: 'flows',
  status: 'failed',
  attempts: [
    {
      status: 'failed',
      error,
      steps: [{ title: 's1: Open the page' }, { title: 's2: Do the thing', error }],
      evidence: ev,
    },
  ],
  ...over,
});

describe('classifyTest: one class per kind of failure', () => {
  it('passed', () => {
    const c = classifyTest({
      project: 'flows',
      status: 'passed',
      attempts: [{ status: 'passed', steps: [] }],
    });
    expect(c.class).toBe('passed');
  });

  it('bug: an expectation shows a different value, with expected and received', () => {
    const c = classifyTest(failed(MSG.expectValue));
    expect(c).toMatchObject({
      class: 'bug',
      expected: '"World"',
      received: '"Hello"',
      failing_step: { id: 's2', title: 'Do the thing' },
    });
    expect(c.reason).toContain('step s2');
  });

  it('bug: the element an expectation looks at is missing', () => {
    const c = classifyTest(failed(MSG.expectMissing));
    expect(c.class).toBe('bug');
    expect(c.reason).toMatch(/not on the page/);
    expect(c.expected).toBe('visible');
  });

  it('bug: the element was found but could not be used (an overlay)', () => {
    const c = classifyTest(failed(MSG.overlay));
    expect(c.class).toBe('bug');
    expect(c.reason).toMatch(/found but could not be used.*intercepts pointer events/);
  });

  it('outdated: the element to act on is not found', () => {
    const c = classifyTest(failed(MSG.actionMissing));
    expect(c.class).toBe('outdated');
    expect(c.reason).toMatch(/not found/);
  });

  it('outdated: the element to act on is ambiguous', () => {
    const c = classifyTest(failed(MSG.strict));
    expect(c.class).toBe('outdated');
    expect(c.reason).toMatch(/ambiguous/);
  });

  it('env: the app could not be reached', () => {
    expect(classifyTest(failed(MSG.refused)).class).toBe('env');
  });

  it('env: a persona secret is missing', () => {
    const c = classifyTest(failed(MSG.secret));
    expect(c.class).toBe('env');
    expect(c.reason).toMatch(/\.env\.refraction/);
  });

  it('env: a server error during the failing step', () => {
    const ev = evidence({
      server_errors: [{ url: 'http://localhost/api/x', status: 503, step_id: 's2' }],
    });
    const c = classifyTest(failed(MSG.expectMissing, {}, ev));
    expect(c.class).toBe('env');
    expect(c.reason).toMatch(/503/);
  });

  it('a server error in another step is not the cause', () => {
    const ev = evidence({
      server_errors: [{ url: 'http://localhost/api/x', status: 503, step_id: 's1' }],
    });
    expect(classifyTest(failed(MSG.expectMissing, {}, ev)).class).toBe('bug');
  });

  it('env: the pre-flight failed, and nothing else is considered', () => {
    const c = classifyTest({
      project: 'flows',
      status: 'failed',
      attempts: [],
      preflightError: 'fetch failed (ECONNREFUSED)',
    });
    expect(c).toMatchObject({ class: 'env' });
    expect(c.reason).toMatch(/dev server is not reachable/);
  });

  it('env: the login failed, so the flow was skipped', () => {
    const c = classifyTest({
      project: 'flows',
      status: 'skipped',
      attempts: [{ status: 'skipped', steps: [] }],
      setupFailed: true,
      persona: 'admin',
    });
    expect(c.class).toBe('env');
    expect(c.reason).toMatch(/login for persona "admin" failed/);
  });

  it('env: the login ends on the wrong page (wrong credentials), not a bug', () => {
    const c = classifyTest(failed(MSG.expectValue, { project: 'setup' }));
    expect(c.class).toBe('env');
    expect(c.reason).toMatch(/login did not succeed.*credentials/);
  });

  it('a login whose button can not be found is outdated like any flow', () => {
    expect(classifyTest(failed(MSG.actionMissing, { project: 'setup' })).class).toBe('outdated');
  });

  it('flaky: failed, then passed', () => {
    const c = classifyTest({
      project: 'flows',
      status: 'flaky',
      attempts: [
        { status: 'failed', error: MSG.expectValue, steps: [] },
        { status: 'passed', steps: [] },
      ],
    });
    expect(c.class).toBe('flaky');
    expect(c.reason).toMatch(/failed 1 time and then passed/);
  });

  it('guardrail_blocked: a guardrail stopped an action in the failing step', () => {
    const ev = evidence({
      decisions: [
        {
          layer: 3,
          kind: 'action',
          outcome: 'needs_approval',
          target: 'button "Delete all orders"',
          reason: 'it matches the risky word "delete"',
          step_id: 's2',
        },
      ],
    });
    const c = classifyTest(failed(MSG.expectValue, {}, ev));
    expect(c.class).toBe('guardrail_blocked');
    expect(c.guardrail).toHaveLength(1);
    expect(c.reason).toContain('Delete all orders');
  });

  it('a block in another step does not make this failure a guardrail one', () => {
    const ev = evidence({
      decisions: [
        {
          layer: 2,
          kind: 'request',
          outcome: 'blocked',
          target: 'POST x',
          reason: 'r',
          step_id: 's1',
        },
      ],
    });
    expect(classifyTest(failed(MSG.expectValue, {}, ev)).class).toBe('bug');
  });

  it('unknown: nothing matches', () => {
    const c = classifyTest(failed(MSG.typeError));
    expect(c.class).toBe('unknown');
    expect(c.reason).toContain('TypeError');
  });

  it('unknown: a failure without any error text', () => {
    const c = classifyTest({
      project: 'flows',
      status: 'failed',
      attempts: [{ status: 'timedOut', steps: [] }],
    });
    expect(c.class).toBe('unknown');
  });
});

describe('classifyTest: precedence', () => {
  const blocked = evidence({
    decisions: [
      { layer: 3, kind: 'action', outcome: 'blocked', target: 'a', reason: 'r', step_id: 's2' },
    ],
    server_errors: [{ url: 'u', status: 500, step_id: 's2' }],
  });

  it('guardrail_blocked beats env', () => {
    expect(classifyTest(failed(MSG.refused, {}, blocked)).class).toBe('guardrail_blocked');
  });

  it('env beats bug and outdated', () => {
    const ev = evidence({ server_errors: [{ url: 'u', status: 502, step_id: 's2' }] });
    expect(classifyTest(failed(MSG.actionMissing, {}, ev)).class).toBe('env');
    expect(classifyTest(failed(MSG.expectValue, {}, ev)).class).toBe('env');
  });

  it('flaky is decided by Playwright, even when the failed attempt looked like a bug', () => {
    const attempts: AttemptInput[] = [
      {
        status: 'failed',
        error: MSG.expectValue,
        steps: [{ title: 's1: x', error: MSG.expectValue }],
      },
      { status: 'passed', steps: [] },
    ];
    expect(classifyTest({ project: 'flows', status: 'flaky', attempts }).class).toBe('flaky');
  });

  it('classifies by the last attempt', () => {
    const c = classifyTest({
      project: 'flows',
      status: 'failed',
      attempts: [
        {
          status: 'failed',
          error: MSG.actionMissing,
          steps: [{ title: 's1: x', error: MSG.actionMissing }],
        },
        {
          status: 'failed',
          error: MSG.expectValue,
          steps: [{ title: 's1: x', error: MSG.expectValue }],
        },
      ],
    });
    expect(c.class).toBe('bug');
  });

  it('is deterministic', () => {
    const input = failed(MSG.expectValue);
    expect(classifyTest(input)).toEqual(classifyTest(input));
  });
});

describe('helpers and schemas', () => {
  it('strips colour codes before matching', () => {
    expect(stripAnsi(MSG.coloured)).not.toContain('\u001b');
    expect(classifyTest(failed(MSG.coloured)).class).toBe('bug');
  });

  it('reads the step id from a step title', () => {
    expect(parseStepTitle('s2: Delete order 7')).toEqual({ id: 's2', title: 'Delete order 7' });
    expect(parseStepTitle('Before Hooks')).toBeUndefined();
  });

  it('reads expected and received', () => {
    expect(expectedReceived('Expected: "a"\nReceived: "b"')).toEqual({
      expected: '"a"',
      received: '"b"',
    });
    expect(expectedReceived('nothing here')).toEqual({});
  });

  it('a result and a run record round trip through their schemas', () => {
    const result = FlowRunResultSchema.parse({ flow_id: 'f', class: 'passed', reason: 'ok' });
    expect(result.evidence).toEqual({});
    const run = RunRecordSchema.parse({
      version: 1,
      run_id: '20261125-100000-ab12',
      trigger: 'run',
      started_at: '2026-11-25T10:00:00.000Z',
      duration_ms: 10,
      base_url: 'http://localhost:3000',
      preflight: { ok: true },
      playwright_exit_code: 0,
      summary: { ...emptySummary(), passed: 1 },
      flows: [result],
    });
    expect(run.summary.passed).toBe(1);
  });
});

describe('classifyTest: a failed reset', () => {
  it('env: the reset command failed before the run, and nothing else is looked at', () => {
    const c = classifyTest({
      project: 'flows',
      status: 'failed',
      attempts: [],
      resetError: 'exit 3: could not connect to the database',
    });
    expect(c.class).toBe('env');
    expect(c.reason).toMatch(/reset command failed.*nothing was run.*could not connect/);
  });

  it('env: the fixture could not reset before a retry or repetition', () => {
    const message = 'Error: Refraction reset command failed (exit 1): seed script crashed';
    const c = classifyTest({
      project: 'flows',
      status: 'failed',
      attempts: [{ status: 'failed', error: message, steps: [] }],
    });
    expect(c.class).toBe('env');
    expect(c.reason).toMatch(/before a retry or repetition.*seed script crashed/);
  });

  it('beats a guardrail decision in the same test', () => {
    const ev = evidence({
      decisions: [{ layer: 3, kind: 'action', outcome: 'blocked', target: 'a', reason: 'r' }],
    });
    const c = classifyTest({
      project: 'flows',
      status: 'failed',
      attempts: [
        {
          status: 'failed',
          error: 'Error: Refraction reset command failed (exit 1)',
          steps: [],
          evidence: ev,
        },
      ],
    });
    expect(c.class).toBe('env');
  });
});

describe('classifyTest: a missing browser', () => {
  it('env, with the command that fixes it', () => {
    const message = `Error: browserType.launch: Executable doesn't exist at /Users/x/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome
╔═════════════════════════════════════════════════════════════════════════╗
║ Looks like Playwright Test or Playwright was just installed or updated. ║
║ Please run the following command to download new browsers:              ║
║     npx playwright install                                              ║
╚═════════════════════════════════════════════════════════════════════════╝`;
    const c = classifyTest({
      project: 'setup',
      status: 'failed',
      attempts: [{ status: 'failed', error: message, steps: [] }],
    });
    expect(c.class).toBe('env');
    expect(c.reason).toMatch(/not downloaded.*npx playwright install chromium/);
  });
});
