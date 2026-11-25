import {
  type Decision,
  type DecisionOutcome,
  describeInPage,
  type ElementDescriptor,
  type GuardrailDecision,
} from '@refraction/core';
import type { Locator } from 'playwright';

/** Describe the single element a locator matches (call after checking it matches exactly one). */
export async function describeElement(locator: Locator, code: string): Promise<ElementDescriptor> {
  const described = await locator.evaluate(describeInPage);
  return { ...described, locator: code };
}

/** Everything a session decided, in order (ARCHITECTURE §2.3: audit). */
export class DecisionLog {
  readonly entries: GuardrailDecision[] = [];
  /** Requests that passed, counted rather than listed. */
  allowedRequests = 0;

  add(d: Decision, stepId?: string): GuardrailDecision {
    const entry: GuardrailDecision = {
      ...d,
      at: new Date().toISOString(),
      ...(stepId ? { step_id: stepId } : {}),
    };
    this.entries.push(entry);
    return entry;
  }

  get mark(): number {
    return this.entries.length;
  }

  since(mark: number): GuardrailDecision[] {
    return this.entries.slice(mark);
  }

  /** Decisions that stopped or changed something, not the routine "allowed" ones. */
  get notable(): GuardrailDecision[] {
    return this.entries.filter((e) => e.outcome !== 'allowed');
  }

  summary(): {
    counts: Record<DecisionOutcome, number>;
    allowedRequests: number;
    notable: GuardrailDecision[];
  } {
    const counts: Record<DecisionOutcome, number> = {
      allowed: 0,
      blocked: 0,
      needs_approval: 0,
      skipped: 0,
      dismissed: 0,
    };
    for (const e of this.entries) counts[e.outcome]++;
    return { counts, allowedRequests: this.allowedRequests, notable: this.notable };
  }
}
