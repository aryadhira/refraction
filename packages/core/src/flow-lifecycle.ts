import {
  type Approval,
  contentHash,
  effectiveStatus,
  type FlowFile,
  type FlowSaveInput,
  REASON_TEXT,
} from './flow-file';

export class FlowLifecycleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowLifecycleError';
  }
}

export interface SaveResult {
  file: FlowFile;
  /** True when the steps, expectations or other approved content differ from what was stored. */
  contentChanged: boolean;
  /** True when a previously approved flow went back to draft because of this save. */
  demoted: boolean;
}

/**
 * Create or update a flow from agent input. Status and approval are never taken from input.
 * If the new content is exactly what the user approved, the approval stays; otherwise the flow is a
 * draft and the approval is dropped. Changing only the name, priority, description or source keeps
 * everything.
 */
export function saveFlow(existing: FlowFile | undefined, input: FlowSaveInput): SaveResult {
  const next = {
    id: input.id,
    name: input.name,
    persona: input.persona,
    kind: input.kind,
    priority: input.priority,
    ...(input.description !== undefined ? { description: input.description } : {}),
    preconditions: input.preconditions,
    steps: input.steps,
    ...(input.source ? { source: input.source } : {}),
  };
  const newHash = contentHash(next);

  if (!existing) {
    return { file: { ...next, status: 'draft' }, contentChanged: true, demoted: false };
  }
  const contentChanged = newHash !== contentHash(existing);
  const matchesApproval = existing.approval?.content_hash === newHash;
  if (matchesApproval && existing.approval) {
    // Same content the user approved (also when someone had edited it and it was restored).
    return {
      file: { ...next, status: existing.status, approval: existing.approval },
      contentChanged,
      demoted: false,
    };
  }
  return {
    file: { ...next, status: 'draft' },
    contentChanged,
    demoted: effectiveStatus(existing).status !== 'draft',
  };
}

export interface ApproveInput {
  via: Approval['via'];
  user_said?: string;
  approved_risky_steps?: string[];
  now?: Date;
}

/**
 * Record the user's approval of the flow's current content. A draft becomes `approved`. A flow that
 * is already valid keeps its status and only has its approved risky steps amended.
 */
export function approveFlow(flow: FlowFile, input: ApproveInput): FlowFile {
  const stepIds = new Set(flow.steps.map((s) => s.id));
  const risky = [...new Set(input.approved_risky_steps ?? [])];
  const unknown = risky.filter((id) => !stepIds.has(id));
  if (unknown.length) {
    throw new FlowLifecycleError(
      `unknown step id${unknown.length > 1 ? 's' : ''} in approved_risky_steps: ${unknown.join(', ')}`,
    );
  }
  const current = effectiveStatus(flow);
  const approval: Approval = {
    content_hash: contentHash(flow),
    approved_at: (input.now ?? new Date()).toISOString(),
    via: input.via,
    ...(input.user_said ? { user_said: input.user_said } : {}),
    approved_risky_steps: risky,
  };
  return { ...flow, status: current.status === 'draft' ? 'approved' : current.status, approval };
}

export type CanRecord = { ok: true } | { ok: false; reason: string };

/** Only approved flows are recorded. `active` and `stale` ones can be re-recorded (ADR-0021). */
export function canRecord(flow: FlowFile): CanRecord {
  const eff = effectiveStatus(flow);
  if (eff.status !== 'draft') return { ok: true };
  const why = eff.reason ? `, because ${REASON_TEXT[eff.reason]}` : '';
  return {
    ok: false,
    reason: `Flow "${flow.id}" is a draft${why}. Show it to the user and call refraction_flow_approve once they confirm.`,
  };
}

/** After a recording: `active` if the replay passed, otherwise back to `approved`. */
export function recordFinished(flow: FlowFile, replayPassed: boolean): FlowFile {
  const can = canRecord(flow);
  if (!can.ok) throw new FlowLifecycleError(can.reason);
  return { ...flow, status: replayPassed ? 'active' : 'approved' };
}

/** A run found the flow's locators broken (used by the run path in a later slice). */
export function markStale(flow: FlowFile): FlowFile {
  if (effectiveStatus(flow).status !== 'active') {
    throw new FlowLifecycleError(`only an active flow can become stale ("${flow.id}")`);
  }
  return { ...flow, status: 'stale' };
}
