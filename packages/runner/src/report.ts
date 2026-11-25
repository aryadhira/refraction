import { type AttemptInput, stripAnsi } from '@refraction/core';

/** The subset of Playwright's JSON reporter output that we read. */
interface JsonStep {
  title: string;
  error?: { message?: string };
}
interface JsonResult {
  status: AttemptInput['status'];
  retry?: number;
  duration?: number;
  error?: { message?: string };
  errors?: { message?: string }[];
  steps?: JsonStep[];
  attachments?: { name: string; path?: string }[];
}
interface JsonTest {
  projectName: string;
  status: 'expected' | 'unexpected' | 'flaky' | 'skipped';
  results: JsonResult[];
}
interface JsonSpec {
  title: string;
  file: string;
  tests: JsonTest[];
}
interface JsonSuite {
  specs?: JsonSpec[];
  suites?: JsonSuite[];
}
export interface JsonReport {
  suites?: JsonSuite[];
  errors?: { message?: string }[];
}

export type TestStatus = 'passed' | 'failed' | 'flaky' | 'skipped';

/** One attempt of a test: what Playwright saw, before the evidence file is attached. */
export interface RawAttempt extends AttemptInput {
  retry: number;
  durationMs: number;
  /** Absolute path of Playwright's trace for this attempt, if it kept one. */
  trace?: string;
}

/** One test as Playwright ran it: a flow in the `flows` project, or a login in `setup`. */
export interface RawTest {
  /** The spec file name without its extension: the flow id. */
  flowId: string;
  project: string;
  title: string;
  status: TestStatus;
  attempts: RawAttempt[];
}

const STATUS: Record<JsonTest['status'], TestStatus> = {
  expected: 'passed',
  unexpected: 'failed',
  flaky: 'flaky',
  skipped: 'skipped',
};

/** `delete-order.spec.ts` and `_login.admin.setup.ts` give the flow ids `delete-order` and `_login.admin`. */
export const flowIdFromFile = (file: string): string =>
  (file.split(/[\\/]/).pop() ?? file).replace(/\.(spec|setup)\.[jt]s$/, '');

function* walk(suites: JsonSuite[] | undefined): Generator<JsonSpec> {
  for (const suite of suites ?? []) {
    yield* suite.specs ?? [];
    yield* walk(suite.suites);
  }
}

function attemptOf(r: JsonResult, index: number): RawAttempt {
  const message = r.error?.message ?? r.errors?.[0]?.message;
  const trace = r.attachments?.find((a) => a.name === 'trace')?.path;
  return {
    retry: r.retry ?? index,
    durationMs: r.duration ?? 0,
    status: r.status,
    ...(message ? { error: stripAnsi(message) } : {}),
    steps: (r.steps ?? []).map((s) => ({
      title: s.title,
      ...(s.error ? { error: stripAnsi(s.error.message ?? 'failed') } : {}),
    })),
    ...(trace ? { trace } : {}),
  };
}

/** Read Playwright's JSON report into tests with their attempts and steps. */
export function parseReport(report: JsonReport): { tests: RawTest[]; globalErrors: string[] } {
  const tests: RawTest[] = [];
  for (const spec of walk(report.suites)) {
    for (const t of spec.tests) {
      tests.push({
        flowId: flowIdFromFile(spec.file),
        project: t.projectName,
        title: spec.title,
        status: STATUS[t.status],
        attempts: t.results.map(attemptOf),
      });
    }
  }
  const globalErrors = (report.errors ?? []).map((e) => stripAnsi(e.message ?? '').slice(0, 2000));
  return { tests, globalErrors };
}
