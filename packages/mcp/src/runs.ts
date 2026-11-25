import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { regenerateProject, specFileNameFor } from '@refraction/codegen';
import {
  effectiveStatus,
  type FlowFile,
  type FlowRunResult,
  listFlows,
  loadConfig,
  markStale,
  type RunClass,
  type RunRecord,
  RunRecordSchema,
  readFlow,
  writeFlow,
} from '@refraction/core';
import {
  classifyRun,
  type FlowMeta,
  RUNS_DIR,
  type RunOutcome,
  runFlows,
} from '@refraction/runner';
import { mustRead, statusView } from './flows';

/** What the agent should do next, by class (ADR-0026). Plain language: it is read to the user too. */
export function nextStepFor(
  r: Pick<FlowRunResult, 'class' | 'flow_id' | 'expected' | 'received'>,
): string {
  switch (r.class) {
    case 'passed':
      return 'Nothing to do.';
    case 'bug':
      return `The app no longer does what the flow expects${r.expected ? ` (expected ${r.expected}${r.received ? `, got ${r.received}` : ''})` : ''}. Fix the app and run again. Do not change the flow's expectations to make it pass without asking the user.`;
    case 'outdated':
      return `The UI changed, so this flow's locators no longer match; the flow is now stale. Record it again with refraction_record_start (its approval still applies while its steps are unchanged), then run again.`;
    case 'env':
      return 'This is not a test result: something around the app is not working. Tell the user what the reason says. Do not change the app or the flow for it.';
    case 'flaky':
      return 'It passed only on a retry. Tell the user: it is unstable (often a timing problem in the app or in the flow), not necessarily broken.';
    case 'guardrail_blocked':
      return 'A guardrail stopped an action. Do not work around it. Ask the user whether that action is intended. If it is, they approve the step as risky (refraction_flow_approve with approved_risky_steps) and the flow is recorded again; if not, the app changed in a dangerous way, which is a bug to fix.';
    case 'unknown':
      return 'Refraction could not classify this failure. Read the reason, tell the user, and do not guess.';
  }
}

export interface ExecuteOptions {
  /** Flows to run (their specs). Login flows run automatically before them. */
  flows: FlowFile[];
  repeatEach?: number;
  trigger: 'run' | 'record';
}

export interface ExecutedRun {
  record: RunRecord;
  outcome: RunOutcome;
  /** Flows that became stale because of this run. */
  stale: string[];
  /** Recordings that could not be turned into specs, with the reason. */
  skipped: { file: string; error: string }[];
}

const metaOf = (f: FlowFile): FlowMeta => ({
  id: f.id,
  name: f.name,
  persona: f.persona,
  kind: f.kind,
});

/**
 * Regenerate the project's files, run the given flows, classify the result, store it under
 * `.refraction/runs/<id>/run.json` and mark `outdated` flows stale (ADR-0024, ADR-0026).
 */
export async function executeRun(dir: string, opts: ExecuteOptions): Promise<ExecutedRun> {
  const config = await loadConfig(dir);
  // Specs and the support file are rewritten from recordings and approvals before every run.
  const regenerated = await regenerateProject(dir);

  const all = (await listFlows(dir)).flatMap((e) => (e.flow ? [e.flow] : []));
  const outcome = await runFlows({
    projectDir: dir,
    baseUrl: config.base_url,
    files: opts.flows.map((f) => specFileNameFor(f)),
    repeatEach: opts.repeatEach,
  });
  const classified = classifyRun(outcome, all.map(metaOf));

  // Only the flows that were asked for, plus any login that failed (it explains the others).
  const wanted = new Set(opts.flows.map((f) => f.id));
  const flows = classified.flows.filter(
    (f) => wanted.has(f.flow_id) || (f.flow_id.startsWith('_login.') && f.class !== 'passed'),
  );
  const summary = { ...classified.summary };
  for (const key of Object.keys(summary) as RunClass[])
    summary[key] = flows.filter((f) => f.class === key).length;

  const record: RunRecord = {
    version: 1,
    run_id: outcome.runId,
    trigger: opts.trigger,
    started_at: outcome.startedAt,
    duration_ms: outcome.durationMs,
    base_url: config.base_url,
    preflight: outcome.preflight,
    playwright_exit_code: outcome.exitCode,
    summary,
    flows,
    global_errors: outcome.globalErrors,
  };
  await writeFile(join(outcome.runDir, 'run.json'), `${JSON.stringify(record, null, 2)}\n`);

  // An outdated flow is stale until it is recorded again; its approval is untouched.
  const stale: string[] = [];
  for (const r of flows) {
    if (r.class !== 'outdated') continue;
    const flow = await readFlow(dir, r.flow_id).catch(() => undefined);
    if (flow && flow.kind === 'flow' && effectiveStatus(flow).status === 'active') {
      await writeFlow(dir, markStale(flow));
      stale.push(r.flow_id);
    }
  }
  return { record, outcome, stale, skipped: regenerated.skipped };
}

/** The result of a run, shaped for the agent. */
export function runView(run: ExecutedRun) {
  const { record } = run;
  const flows = record.flows.map((f) => ({
    flow_id: f.flow_id,
    ...(f.name ? { name: f.name } : {}),
    class: f.class,
    reason: f.reason,
    ...(f.failing_step ? { failing_step: f.failing_step } : {}),
    ...(f.expected ? { expected: f.expected } : {}),
    ...(f.received ? { received: f.received } : {}),
    ...(f.guardrail.length ? { guardrail: f.guardrail } : {}),
    ...(f.notes.length ? { notes: f.notes } : {}),
    ...(f.repetitions ? { repetitions: f.repetitions } : {}),
    evidence: f.evidence,
    next_step: nextStepFor(f),
  }));
  return {
    run_id: record.run_id,
    ok: record.flows.length > 0 && record.flows.every((f) => f.class === 'passed'),
    summary: record.summary,
    duration_ms: record.duration_ms,
    run_dir: join(RUNS_DIR, record.run_id),
    ...(record.preflight.ok ? {} : { preflight: record.preflight }),
    ...(run.stale.length ? { marked_stale: run.stale } : {}),
    ...(run.skipped.length ? { unreadable_recordings: run.skipped } : {}),
    ...(record.global_errors.length ? { global_errors: record.global_errors } : {}),
    flows,
  };
}

export async function getRunTool(dir: string, runId: string) {
  const file = join(dir, RUNS_DIR, runId, 'run.json');
  if (!existsSync(file)) {
    const dirRoot = join(dir, RUNS_DIR);
    const ids = existsSync(dirRoot)
      ? (await readdir(dirRoot))
          .filter((n) => existsSync(join(dirRoot, n, 'run.json')))
          .sort()
          .slice(-5)
      : [];
    throw new Error(
      `No run "${runId}".${ids.length ? ` The latest runs: ${ids.join(', ')}.` : ' There are no runs yet; call refraction_run.'}`,
    );
  }
  const record = RunRecordSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  return {
    ...record,
    flows: record.flows.map((f) => ({ ...f, next_step: nextStepFor(f) })),
    run_dir: join(RUNS_DIR, record.run_id),
  };
}

/** Active flows to run, or the named ones; a named flow that is not active is an error. */
export async function chooseFlows(dir: string, ids?: string[]): Promise<FlowFile[]> {
  if (ids) {
    const chosen: FlowFile[] = [];
    for (const id of ids) {
      const flow = await mustRead(dir, id);
      const { status } = statusView(flow);
      if (flow.kind !== 'flow' || status !== 'active') {
        throw new Error(
          `Flow "${id}" is ${flow.kind === 'login' ? 'a login flow (it runs automatically before the others)' : `not active (it is ${status})`}. Only active flows run.`,
        );
      }
      chosen.push(flow);
    }
    return chosen;
  }
  const all = (await listFlows(dir)).flatMap((e) => (e.flow ? [e.flow] : []));
  const active = all.filter((f) => f.kind === 'flow' && effectiveStatus(f).status === 'active');
  if (active.length === 0) {
    throw new Error(
      'There are no active flows to run. Record an approved flow with refraction_record_start first.',
    );
  }
  return active;
}
