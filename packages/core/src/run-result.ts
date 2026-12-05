import { z } from 'zod';

/**
 * What a run produces (ARCHITECTURE §2.5, ADR-0024, ADR-0026). The fixture in the generated support
 * file writes one `Evidence` file per test attempt; the runner reads them; the classifier turns
 * Playwright's result plus the evidence into a `RunClass`.
 */

export const RunClassSchema = z.enum([
  'passed',
  'bug',
  'outdated',
  'env',
  'flaky',
  'guardrail_blocked',
  'unknown',
]);
export type RunClass = z.infer<typeof RunClassSchema>;

/** A guardrail decision as the fixture logs it. Loose on purpose: it is read back from disk. */
export const EvidenceDecisionSchema = z.object({
  layer: z.number(),
  kind: z.string(),
  outcome: z.string(),
  target: z.string(),
  reason: z.string(),
  step_id: z.string().optional(),
  at: z.string().optional(),
});
export type EvidenceDecision = z.infer<typeof EvidenceDecisionSchema>;

export const EvidenceSchema = z.object({
  version: z.literal(1),
  /** The flow id (the spec file name without its extension). */
  flow: z.string(),
  /** Playwright project: `setup` for login flows, `flows` for the rest. */
  project: z.string(),
  retry: z.number(),
  steps: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.enum(['passed', 'failed']),
      /** Path relative to the run folder. */
      screenshot: z.string().optional(),
    }),
  ),
  decisions: z.array(EvidenceDecisionSchema),
  console: z.array(
    z.object({ type: z.string(), text: z.string(), step_id: z.string().optional() }),
  ),
  failed_requests: z.array(
    z.object({
      url: z.string(),
      method: z.string(),
      failure: z.string(),
      step_id: z.string().optional(),
    }),
  ),
  /** Responses with status 500 or more. */
  server_errors: z.array(
    z.object({ url: z.string(), status: z.number(), step_id: z.string().optional() }),
  ),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

export const FailingStepSchema = z.object({ id: z.string(), title: z.string() });

export const ClassificationSchema = z.object({
  class: RunClassSchema,
  /** One sentence, in plain language, for the agent and the user. */
  reason: z.string(),
  failing_step: FailingStepSchema.optional(),
  expected: z.string().optional(),
  received: z.string().optional(),
  /** Guardrail decisions that stopped something in the failing step. */
  guardrail: z.array(EvidenceDecisionSchema).default([]),
});
export type Classification = z.infer<typeof ClassificationSchema>;

export const FlowRunResultSchema = ClassificationSchema.extend({
  flow_id: z.string(),
  name: z.string().optional(),
  persona: z.string().optional(),
  duration_ms: z.number().default(0),
  attempts: z.number().default(1),
  /** Paths relative to the run folder. */
  evidence: z
    .object({
      file: z.string().optional(),
      screenshot: z.string().optional(),
      trace: z.string().optional(),
    })
    .default({}),
  /** Blocked requests and dismissed dialogs that did not fail the test, as notes. */
  notes: z.array(z.string()).default([]),
  /** With repeat_each: how many times the flow ran and how many did not pass. */
  repetitions: z.object({ total: z.number(), not_passed: z.number() }).optional(),
});
export type FlowRunResult = z.infer<typeof FlowRunResultSchema>;

/** The reset command as a run saw it. */
export const ResetResultSchema = z.object({
  ran: z.boolean(),
  ok: z.boolean(),
  exit_code: z.number().nullable().optional(),
  timed_out: z.boolean().optional(),
  /** The last lines of the command's output. */
  output_tail: z.string().optional(),
  duration_ms: z.number().optional(),
});
export type ResetResult = z.infer<typeof ResetResultSchema>;

export const RunRecordSchema = z.object({
  version: z.literal(1),
  run_id: z.string(),
  /** `run`: refraction_run. `record`: the replay that ends a recording. `check`: a login check. */
  trigger: z.enum(['run', 'record', 'check']),
  started_at: z.string(),
  duration_ms: z.number(),
  base_url: z.string(),
  preflight: z.object({ ok: z.boolean(), error: z.string().optional() }),
  /** Present when the project has a `reset_command`. */
  reset: ResetResultSchema.optional(),
  playwright_exit_code: z.number().nullable(),
  summary: z.record(RunClassSchema, z.number()),
  flows: z.array(FlowRunResultSchema),
  /** Errors outside any test, for example a config that fails to load. */
  global_errors: z.array(z.string()).default([]),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

export function emptySummary(): Record<RunClass, number> {
  return { passed: 0, bug: 0, outdated: 0, env: 0, flaky: 0, guardrail_blocked: 0, unknown: 0 };
}
