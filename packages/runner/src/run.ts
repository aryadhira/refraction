import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PATHS } from '@refraction/codegen';
import type { Evidence, ResetResult } from '@refraction/core';
import { readEvidence } from './evidence';
import { preflight as checkApp, type PreflightResult } from './preflight';
import { findProjectPackage } from './project-package';
import { type JsonReport, parseReport, type RawAttempt, type RawTest } from './report';
import { describeResetFailure, runReset } from './reset';

export const RUNS_DIR = '.refraction/runs';

/** `YYYYMMDD-HHMMSS-<4 hex>`: sorts by time and stays unique within a second. */
export function newRunId(now: Date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const stamp = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
  return `${stamp}-${randomBytes(2).toString('hex')}`;
}

export const runDirFor = (projectDir: string, runId: string): string =>
  join(projectDir, RUNS_DIR, runId);

export interface RunOptions {
  projectDir: string;
  /** The app's URL, for the pre-flight request. */
  baseUrl: string;
  /** Only run these spec files (names inside tests/refraction, e.g. "create-invoice.spec.ts"). */
  files?: string[];
  /** Run every flow this many times (Playwright --repeat-each). */
  repeatEach?: number;
  runId?: string;
  /** The project's `reset_command`: run once after the pre-flight, before Playwright. */
  resetCommand?: string;
  /** Extra env for the test process (e.g. persona secrets). */
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  /** Skip the pre-flight request (tests). */
  skipPreflight?: boolean;
}

/** An attempt with its evidence file attached. */
export interface Attempt extends RawAttempt {
  evidence?: Evidence;
}
export interface TestOutcome extends Omit<RawTest, 'attempts'> {
  attempts: Attempt[];
}

export interface RunOutcome {
  runId: string;
  /** Absolute path of `.refraction/runs/<id>`. */
  runDir: string;
  startedAt: string;
  durationMs: number;
  preflight: PreflightResult;
  /** The reset command's result, when the project has one. */
  reset?: ResetResult;
  /** Set when the reset failed: nothing was run. */
  resetError?: string;
  /** Playwright's exit code, or null if it was not run or was killed. */
  exitCode: number | null;
  tests: TestOutcome[];
  /** Errors outside any test, e.g. a config that fails to load. */
  globalErrors: string[];
  /** Tail of Playwright's stderr, for diagnosing a run that produced no report. */
  stderr: string;
}

/**
 * Resolve the Playwright CLI from the project itself, so the runner uses the same
 * @playwright/test instance the generated specs import.
 */
export function resolvePlaywrightCli(projectDir: string): string {
  const pkg = findProjectPackage(projectDir, '@playwright/test');
  if (!pkg) {
    throw new Error(
      '@playwright/test is not installed in this project. Install it (refraction_check_env gives the exact command).',
    );
  }
  return join(dirname(pkg), 'cli.js');
}

/**
 * Run the generated specs with Playwright and collect what the fixture recorded. No LLM involved.
 * Classification is a separate, pure step (`classifyRun`).
 */
export async function runFlows(opts: RunOptions): Promise<RunOutcome> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const runId = opts.runId ?? newRunId();
  const runDir = runDirFor(opts.projectDir, runId);
  await mkdir(runDir, { recursive: true });

  const outcome = (over: Partial<RunOutcome>): RunOutcome => ({
    runId,
    runDir,
    startedAt,
    durationMs: Date.now() - started,
    preflight: { ok: true },
    exitCode: null,
    tests: [],
    globalErrors: [],
    stderr: '',
    ...over,
  });

  // No point starting a browser, and waiting out every timeout, when the app is down.
  const check = opts.skipPreflight ? { ok: true } : await checkApp(opts.baseUrl);
  if (!check.ok) return outcome({ preflight: check });

  // Put the app's data back to a known state. If that fails nothing is run: it is not a test result.
  let reset: ResetResult | undefined;
  if (opts.resetCommand) {
    reset = await runReset(opts.resetCommand, { cwd: opts.projectDir });
    if (!reset.ok) {
      return outcome({ reset, resetError: describeResetFailure(opts.resetCommand, reset) });
    }
  }

  const cli = resolvePlaywrightCli(opts.projectDir);
  const reportFile = join(runDir, 'playwright.json');
  const args = [cli, 'test', '--config', PATHS.config, '--reporter=json'];
  // Positional filters are regexes on the file path; escape dots in file names.
  for (const f of opts.files ?? []) args.push(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (opts.repeatEach && opts.repeatEach > 1) args.push('--repeat-each', String(opts.repeatEach));

  const { code, stderr } = await new Promise<{ code: number | null; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, args, {
        cwd: opts.projectDir,
        env: {
          ...process.env,
          ...opts.env,
          REFRACTION_RUN_DIR: runDir,
          PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile,
          PLAYWRIGHT_JSON_OUTPUT_NAME: reportFile,
          FORCE_COLOR: '0',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let err = '';
      child.stderr.on('data', (d: Buffer) => {
        err = (err + d.toString()).slice(-8000);
      });
      const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 10 * 60_000);
      child.on('error', reject);
      child.on('close', (c) => {
        clearTimeout(timer);
        resolve({ code: c, stderr: err });
      });
    },
  );

  let report: JsonReport = { errors: [{ message: `No report produced. ${stderr}` }] };
  try {
    report = JSON.parse(await readFile(reportFile, 'utf8')) as JsonReport;
  } catch {
    // keep the fallback report
  }
  const parsed = parseReport(report);
  const tests: TestOutcome[] = [];
  for (const t of parsed.tests) {
    const attempts: Attempt[] = [];
    for (const a of t.attempts) {
      attempts.push({ ...a, evidence: await readEvidence(runDir, t.flowId, a.retry) });
    }
    tests.push({ ...t, attempts });
  }
  return outcome({ exitCode: code, tests, globalErrors: parsed.globalErrors, stderr, reset });
}
