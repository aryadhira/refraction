import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PATHS, specFileNameFor } from '@refraction/codegen';
import {
  approveFlow,
  contentHash,
  deleteFlow,
  type EffectiveStatus,
  effectiveStatus,
  type FlowFile,
  FlowFileSchema,
  type FlowSaveInput,
  type FlowStatus,
  FlowStoreError,
  listFlows,
  loadConfig,
  REASON_TEXT,
  readFlow,
  renderForApproval,
  saveFlow,
  writeFlow,
} from '@refraction/core';

/** How a flow shows up in tool results: the status that counts, and why if it isn't the stored one. */
export function statusView(flow: FlowFile): { status: FlowStatus; note?: string } {
  const eff: EffectiveStatus = effectiveStatus(flow);
  return {
    status: eff.status,
    ...(eff.reason
      ? {
          note: `This flow says "${flow.status}", but ${REASON_TEXT[eff.reason]}, so it counts as a draft.`,
        }
      : {}),
  };
}

export async function mustRead(dir: string, id: string): Promise<FlowFile> {
  const flow = await readFlow(dir, id);
  if (!flow) {
    throw new Error(
      `No flow "${id}". Save it first with refraction_flow_save (see refraction_flow_list).`,
    );
  }
  return flow;
}

export async function saveFlowTool(dir: string, input: FlowSaveInput) {
  const config = await loadConfig(dir);
  if (!config.personas[input.persona]) {
    throw new Error(
      `Unknown persona "${input.persona}". Configured: ${Object.keys(config.personas).join(', ')}`,
    );
  }
  const existing = await readFlow(dir, input.id);
  const result = saveFlow(existing, input);
  await writeFlow(dir, result.file);
  const view = statusView(result.file);
  const kept = !result.contentChanged && view.status !== 'draft';
  return {
    flow_id: result.file.id,
    status: view.status,
    created: !existing,
    content_changed: result.contentChanged,
    ...(result.demoted
      ? { warning: 'The steps or expectations changed, so the earlier approval no longer applies.' }
      : {}),
    next_step:
      view.status === 'draft'
        ? "Show this flow to the user in plain language and ask them to confirm it. Then call refraction_flow_approve. Never approve on the user's behalf."
        : kept
          ? 'The approved content is unchanged, so the approval still applies. Call refraction_record_start when you want to (re)record it.'
          : 'Call refraction_record_start to record it.',
  };
}

function hasFile(dir: string, rel: string): boolean {
  return existsSync(join(dir, rel));
}

export async function listFlowsTool(
  dir: string,
  filter: { status?: FlowStatus; persona?: string },
) {
  const entries = await listFlows(dir);
  const flows = [];
  const broken = [];
  for (const e of entries) {
    if (!e.flow) {
      broken.push({ id: e.id, error: e.error });
      continue;
    }
    const view = statusView(e.flow);
    if (filter.status && view.status !== filter.status) continue;
    if (filter.persona && e.flow.persona !== filter.persona) continue;
    flows.push({
      id: e.flow.id,
      name: e.flow.name,
      persona: e.flow.persona,
      kind: e.flow.kind,
      priority: e.flow.priority,
      status: view.status,
      ...(view.note ? { note: view.note } : {}),
      steps: e.flow.steps.length,
    });
  }
  return { flows, ...(broken.length ? { unreadable: broken } : {}) };
}

export async function getFlowTool(dir: string, id: string) {
  const flow = await mustRead(dir, id);
  const view = statusView(flow);
  return {
    flow: {
      id: flow.id,
      name: flow.name,
      persona: flow.persona,
      kind: flow.kind,
      priority: flow.priority,
      description: flow.description,
      preconditions: flow.preconditions,
      steps: flow.steps,
      source: flow.source,
    },
    status: view.status,
    ...(view.note ? { note: view.note } : {}),
    approval: flow.approval
      ? {
          approved_at: flow.approval.approved_at,
          via: flow.approval.via,
          approved_risky_steps: flow.approval.approved_risky_steps,
          matches_current_content: flow.approval.content_hash === contentHash(flow),
        }
      : null,
    has_recording: hasFile(dir, `${PATHS.recordingsDir}/${flow.id}.json`),
    has_spec: hasFile(dir, `${PATHS.testsDir}/${specFileNameFor(flow)}`),
  };
}

/** Remove the flow file and what Refraction generated from it. Git is the safety net. */
export async function deleteFlowTool(dir: string, id: string) {
  const flow = await mustRead(dir, id).catch(async (e) => {
    // A flow file that can't be parsed can still be deleted by id.
    if (e instanceof FlowStoreError) return undefined;
    throw e;
  });
  const removed: string[] = [];
  if (await deleteFlow(dir, id)) removed.push(`.refraction/flows/${id}.yaml`);
  const recording = `${PATHS.recordingsDir}/${id}.json`;
  if (hasFile(dir, recording)) {
    await rm(join(dir, recording));
    removed.push(recording);
  }
  const kind = flow?.kind ?? (id.startsWith('_login.') ? 'login' : 'flow');
  const spec = `${PATHS.testsDir}/${specFileNameFor({ id, kind })}`;
  if (hasFile(dir, spec)) {
    await rm(join(dir, spec));
    removed.push(spec);
  }
  return {
    deleted: id,
    removed,
    ...(kind === 'login'
      ? { note: 'The saved login state in .refraction/.auth/ was left in place.' }
      : {}),
  };
}

export interface PreparedApproval {
  flow: FlowFile;
  riskySteps: string[];
  /** The flow in plain language, with the risky steps called out. */
  text: string;
  hash: string;
  /** The flow is already approved with exactly these risky steps. */
  alreadyApproved: boolean;
}

export async function prepareApproval(
  dir: string,
  id: string,
  riskySteps: readonly string[] = [],
): Promise<PreparedApproval> {
  const flow = await mustRead(dir, id);
  const risky = [...new Set(riskySteps)];
  const ids = new Set(flow.steps.map((s) => s.id));
  const unknown = risky.filter((r) => !ids.has(r));
  if (unknown.length) {
    throw new Error(
      `Unknown step id in approved_risky_steps: ${unknown.join(', ')}. Steps: ${[...ids].join(', ')}`,
    );
  }
  const current = flow.approval?.approved_risky_steps ?? [];
  const same = risky.length === current.length && risky.every((r) => current.includes(r));
  return {
    flow,
    riskySteps: risky,
    text: renderForApproval(flow, risky),
    hash: contentHash(flow),
    alreadyApproved: effectiveStatus(flow).status !== 'draft' && same,
  };
}

/** Store the user's approval. Re-reads the flow so a concurrent edit is never approved unseen. */
export async function recordApproval(
  dir: string,
  prepared: PreparedApproval,
  how: { via: 'elicitation' | 'chat'; user_said?: string },
): Promise<FlowFile> {
  const latest = await mustRead(dir, prepared.flow.id);
  if (contentHash(latest) !== prepared.hash) {
    throw new Error(
      'The flow changed while it was being approved. Show the user the new version and ask again.',
    );
  }
  const approved = approveFlow(latest, {
    via: how.via,
    user_said: how.user_said,
    approved_risky_steps: prepared.riskySteps,
  });
  FlowFileSchema.parse(approved);
  await writeFlow(dir, approved);
  return approved;
}
