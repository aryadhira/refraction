/** The subset of Playwright's JSON reporter output that we read. */
interface JsonResult {
  status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
  error?: { message?: string };
  errors?: { message?: string }[];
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

export interface TestOutcome {
  title: string;
  file: string;
  project: string;
  status: TestStatus;
  error?: string;
}

export interface RunSummary {
  ok: boolean;
  /** Counts for flow tests only (the `flows` project). */
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  /** Login setup failures (the `setup` project). */
  setupFailed: number;
  tests: TestOutcome[];
  /** Errors outside tests, e.g. a config that fails to load. */
  globalErrors: string[];
}

const STATUS: Record<JsonTest['status'], TestStatus> = {
  expected: 'passed',
  unexpected: 'failed',
  flaky: 'flaky',
  skipped: 'skipped',
};

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes
const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

function* walk(suites: JsonSuite[] | undefined): Generator<JsonSpec> {
  for (const suite of suites ?? []) {
    yield* suite.specs ?? [];
    yield* walk(suite.suites);
  }
}

export function summarize(report: JsonReport): RunSummary {
  const tests: TestOutcome[] = [];
  for (const spec of walk(report.suites)) {
    for (const t of spec.tests) {
      const status = STATUS[t.status];
      const last = t.results.at(-1);
      const message = last?.error?.message ?? last?.errors?.[0]?.message;
      tests.push({
        title: spec.title,
        file: spec.file,
        project: t.projectName,
        status,
        ...(status === 'failed' && message ? { error: stripAnsi(message).slice(0, 2000) } : {}),
      });
    }
  }
  const flows = tests.filter((t) => t.project !== 'setup');
  const count = (s: TestStatus) => flows.filter((t) => t.status === s).length;
  const setupFailed = tests.filter((t) => t.project === 'setup' && t.status === 'failed').length;
  const globalErrors = (report.errors ?? []).map((e) => stripAnsi(e.message ?? '').slice(0, 2000));
  const summary = {
    passed: count('passed'),
    failed: count('failed'),
    flaky: count('flaky'),
    skipped: count('skipped'),
    setupFailed,
  };
  return {
    ok: summary.failed === 0 && setupFailed === 0 && globalErrors.length === 0 && tests.length > 0,
    ...summary,
    tests,
    globalErrors,
  };
}
