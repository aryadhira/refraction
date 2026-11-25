import { relative } from 'node:path';
import {
  type Classification,
  classifyTest,
  emptySummary,
  type FlowRunResult,
  type RunClass,
} from '@refraction/core';
import type { RunOutcome, TestOutcome } from './run';

export interface FlowMeta {
  id: string;
  name?: string;
  persona?: string;
  kind?: 'flow' | 'login';
}

export interface ClassifiedRun {
  flows: FlowRunResult[];
  summary: Record<RunClass, number>;
}

/** Notes for things that were stopped or dismissed but did not fail the flow. */
function notesOf(test: TestOutcome): string[] {
  const last = test.attempts.at(-1);
  return (last?.evidence?.decisions ?? [])
    .filter((d) => d.outcome !== 'allowed')
    .map((d) => `${d.outcome}: ${d.target} (${d.reason})`);
}

function toResult(
  meta: FlowMeta | undefined,
  id: string,
  c: Classification,
  test: TestOutcome | undefined,
  runDir: string,
): FlowRunResult {
  const last = test?.attempts.at(-1);
  const failedStep = c.failing_step?.id;
  const shot = failedStep
    ? last?.evidence?.steps.find((s) => s.id === failedStep)?.screenshot
    : undefined;
  return {
    flow_id: id,
    ...(meta?.name ? { name: meta.name } : {}),
    ...(meta?.persona ? { persona: meta.persona } : {}),
    ...c,
    duration_ms: test?.attempts.reduce((n, a) => n + a.durationMs, 0) ?? 0,
    attempts: test?.attempts.length ?? 0,
    evidence: {
      ...(test ? { file: `evidence/${id}.attempt${last?.retry ?? 0}.json` } : {}),
      ...(shot ? { screenshot: shot } : {}),
      ...(last?.trace ? { trace: relative(runDir, last.trace) } : {}),
    },
    notes: test ? notesOf(test) : [],
  };
}

/**
 * Turn a run into one classified result per flow (ARCHITECTURE §2.5, ADR-0026). `expected` lists the
 * flows that were meant to run, so a flow Playwright never reported is `unknown` rather than missing.
 */
export function classifyRun(outcome: RunOutcome, expected: FlowMeta[]): ClassifiedRun {
  // With --repeat-each a flow is reported several times. The one that counts is the first that did
  // not pass, so a flow that failed once in ten repetitions is not reported as green.
  const repeats = new Map<string, TestOutcome[]>();
  for (const t of outcome.tests) repeats.set(t.flowId, [...(repeats.get(t.flowId) ?? []), t]);
  const byId = new Map(
    [...repeats].map(
      ([id, all]) => [id, all.find((t) => t.status !== 'passed') ?? all[0]] as const,
    ),
  );
  const meta = new Map(expected.map((m) => [m.id, m]));
  const ids = [...new Set([...expected.map((m) => m.id), ...outcome.tests.map((t) => t.flowId)])];

  const failedLogins = outcome.tests
    .filter((t) => t.project === 'setup' && t.status === 'failed')
    .map((t) => meta.get(t.flowId)?.persona ?? t.flowId.replace(/^_login\./, ''));
  const firstGlobal = outcome.globalErrors[0];

  const flows = ids.map((id) => {
    const m = meta.get(id);
    const test = byId.get(id);
    let c: Classification;
    if (!outcome.preflight.ok || outcome.resetError) {
      c = classifyTest({
        project: m?.kind === 'login' ? 'setup' : 'flows',
        status: 'failed',
        attempts: [],
        preflightError: outcome.preflight.ok ? undefined : outcome.preflight.error,
        resetError: outcome.resetError,
      });
    } else if (!test) {
      c = {
        class: 'unknown',
        reason: firstGlobal
          ? `Playwright reported no result for this flow: ${firstGlobal.split('\n')[0]}`
          : 'Playwright reported no result for this flow.',
        guardrail: [],
      };
    } else {
      c = classifyTest({
        project: test.project,
        status: test.status,
        attempts: test.attempts,
        persona: m?.persona,
        // Playwright skips every flow when a login fails.
        setupFailed:
          test.project !== 'setup' && test.status === 'skipped' && failedLogins.length > 0,
      });
    }
    const all = repeats.get(id) ?? [];
    const bad = all.filter((t) => t.status !== 'passed').length;
    const result = toResult(m, id, c, test, outcome.runDir);
    if (all.length > 1) {
      result.repetitions = { total: all.length, not_passed: bad };
      if (bad > 0)
        result.reason = `${result.reason} (${bad} of ${all.length} repetitions did not pass)`;
    }
    return result;
  });

  const summary = emptySummary();
  for (const f of flows) summary[f.class]++;
  return { flows, summary };
}
