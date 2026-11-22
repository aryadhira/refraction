import { spawn } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { PATHS } from '@refraction/codegen';
import { type JsonReport, type RunSummary, summarize } from './report';

export interface RunOptions {
  projectDir: string;
  /** Only run these spec files (names inside tests/refraction, e.g. "create-invoice.spec.ts"). */
  files?: string[];
  /** Only run flows whose title matches (Playwright --grep). */
  grep?: string;
  /** Run every flow this many times (Playwright --repeat-each). */
  repeatEach?: number;
  /** Extra env for the test process (e.g. persona secrets). */
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

export interface RunResult extends RunSummary {
  exitCode: number | null;
  durationMs: number;
  /** Tail of Playwright's stderr, for diagnosing failures. */
  stderr: string;
}

/**
 * Resolve the Playwright CLI from the project itself, so the runner uses the same
 * @playwright/test instance the generated specs import.
 */
export function resolvePlaywrightCli(projectDir: string): string {
  const require = createRequire(join(projectDir, 'package.json'));
  const pkg = require.resolve('@playwright/test/package.json');
  return join(dirname(pkg), 'cli.js');
}

/** Run the generated specs with Playwright and summarize the JSON report. No LLM involved. */
export async function runFlows(opts: RunOptions): Promise<RunResult> {
  const cli = resolvePlaywrightCli(opts.projectDir);
  const resultsDir = join(opts.projectDir, PATHS.testsDir, '.results');
  await mkdir(resultsDir, { recursive: true });
  const reportFile = join(resultsDir, 'report.json');
  await rm(reportFile, { force: true });

  const args = [cli, 'test', '--config', PATHS.config, '--reporter=json'];
  // Positional filters are regexes on the file path; escape dots in file names.
  for (const f of opts.files ?? []) args.push(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (opts.grep) args.push('--grep', opts.grep);
  if (opts.repeatEach && opts.repeatEach > 1) args.push('--repeat-each', String(opts.repeatEach));

  const started = Date.now();
  const { code, stderr } = await new Promise<{ code: number | null; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, args, {
        cwd: opts.projectDir,
        env: {
          ...process.env,
          ...opts.env,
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
  return { ...summarize(report), exitCode: code, durationMs: Date.now() - started, stderr };
}
