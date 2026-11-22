import { describe, expect, it } from 'vitest';
import { summarize } from '../src';

const report = {
  suites: [
    {
      specs: [
        {
          title: 'Admin logs in',
          file: '_login.admin.setup.ts',
          tests: [{ projectName: 'setup', status: 'expected', results: [{ status: 'passed' }] }],
        },
      ],
    },
    {
      suites: [
        {
          specs: [
            {
              title: 'Create invoice',
              file: 'create-invoice.spec.ts',
              tests: [
                { projectName: 'flows', status: 'expected', results: [{ status: 'passed' }] },
                {
                  projectName: 'flows',
                  status: 'unexpected',
                  results: [
                    { status: 'failed', error: { message: '\u001b[31mExpected\u001b[39m' } },
                  ],
                },
                { projectName: 'flows', status: 'flaky', results: [] },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const;

describe('summarize', () => {
  it('counts flow results separately from setup and strips colour codes', () => {
    const s = summarize(structuredClone(report) as never);
    expect(s).toMatchObject({
      passed: 1,
      failed: 1,
      flaky: 1,
      skipped: 0,
      setupFailed: 0,
      ok: false,
    });
    expect(s.tests.find((t) => t.status === 'failed')?.error).toBe('Expected');
  });

  it('is not ok when nothing ran', () => {
    expect(summarize({ suites: [] }).ok).toBe(false);
  });

  it('reports global errors', () => {
    const s = summarize({ errors: [{ message: 'config failed' }] });
    expect(s.ok).toBe(false);
    expect(s.globalErrors).toEqual(['config failed']);
  });
});
