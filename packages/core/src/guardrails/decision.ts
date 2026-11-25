/** Guardrail layers (ADR-0009, ARCHITECTURE §2.3): 1 hosts, 2 network, 3 actions, 4 limits. */
export type GuardrailLayer = 1 | 2 | 3 | 4;

export type DecisionKind =
  | 'action'
  | 'request'
  | 'navigation'
  | 'dialog'
  | 'download'
  | 'websocket';

/**
 * - `allowed`: nothing wrong (or the risky step was approved by the user).
 * - `blocked`: refused outright (hosts, network, limits).
 * - `needs_approval`: a risky action only the user can allow; Refraction does not perform it.
 * - `skipped`: explore mode saw a risky element and left it alone.
 * - `dismissed`: a dialog was dismissed, never accepted.
 */
export type DecisionOutcome = 'allowed' | 'blocked' | 'needs_approval' | 'skipped' | 'dismissed';

export interface Decision {
  layer: GuardrailLayer;
  kind: DecisionKind;
  outcome: DecisionOutcome;
  /** What was judged: a URL, an element description or a dialog message. */
  target: string;
  reason: string;
  /** True when a risky action was allowed because the user approved its step (ADR-0021). */
  approvedRisk?: boolean;
}

/** A decision as logged by a session. */
export interface GuardrailDecision extends Decision {
  at: string;
  step_id?: string;
}

export const allow = (kind: DecisionKind, layer: GuardrailLayer, target: string): Decision => ({
  layer,
  kind,
  outcome: 'allowed',
  target,
  reason: 'allowed',
});

/** Thrown when a guardrail refuses to let Refraction act. Nothing was performed. */
export class GuardrailBlockedError extends Error {
  constructor(readonly decision: Decision) {
    super(formatBlockMessage(decision));
    this.name = 'GuardrailBlockedError';
  }
}

const LAYER_NAME: Record<GuardrailLayer, string> = {
  1: 'host allowlist',
  2: 'network',
  3: 'action filter',
  4: 'limits',
};

/**
 * The message the agent reads when something is blocked. It tells the agent not to look for a
 * workaround: only the user can loosen guardrails (ADR-0009).
 */
export function formatBlockMessage(d: Decision): string {
  const head = `BLOCKED by Refraction guardrail layer ${d.layer} (${LAYER_NAME[d.layer]}): ${d.reason} [${d.target}]. Nothing was done.`;
  const tail =
    d.outcome === 'needs_approval'
      ? 'This looks like a risky action and only the user can approve it. Do not retry it, do not try another way to trigger it, and tell the user what you wanted to do.'
      : 'Do not retry and do not look for a workaround. Tell the user; only they can change guardrails (in .refraction/config.yaml).';
  return `${head} ${tail}`;
}
