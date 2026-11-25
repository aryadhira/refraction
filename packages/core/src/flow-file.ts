import { createHash } from 'node:crypto';
import { z } from 'zod';
import { checkFlow, FlowStepSchema, flowShape } from './flow';

export const FlowStatusSchema = z.enum(['draft', 'approved', 'active', 'stale']);
export type FlowStatus = z.infer<typeof FlowStatusSchema>;

export const FlowPrioritySchema = z.enum(['critical', 'high', 'normal']);

export const FlowSourceSchema = z.object({
  generated_by: z.enum(['agent', 'user']).default('agent'),
  /** Where the agent got the flow from, e.g. `code:app/invoices/new/page.tsx`, `explore:/invoices`. */
  derived_from: z.array(z.string()).default([]),
});

/** How the user confirmed a flow (ADR-0021). */
export const ApprovalSchema = z.object({
  /** Hash of the flow content that was approved. An edit makes it stop matching. */
  content_hash: z.string().regex(/^v\d+:sha256:[0-9a-f]{64}$/),
  approved_at: z.iso.datetime(),
  /** `elicitation`: the host asked the user. `chat`: the agent relayed the user's reply. */
  via: z.enum(['elicitation', 'chat']),
  /** The user's own words, for `chat` approvals. */
  user_said: z.string().optional(),
  /** Steps in which the user allows the risky action (ADR-0020). */
  approved_risky_steps: z.array(z.string()).default([]),
});
export type Approval = z.infer<typeof ApprovalSchema>;

/** What an agent may send when it saves a flow. There is no way to set status or approval. */
export const FlowSaveInputSchema = z
  .strictObject({
    ...flowShape,
    priority: FlowPrioritySchema.default('normal'),
    description: z.string().optional(),
    preconditions: z.array(z.string().min(1)).default([]),
    source: FlowSourceSchema.optional(),
  })
  .superRefine(checkFlow);
export type FlowSaveInput = z.infer<typeof FlowSaveInputSchema>;
export type FlowSaveRawInput = z.input<typeof FlowSaveInputSchema>;

/** A flow as stored in `.refraction/flows/<id>.yaml`. */
export const FlowFileSchema = z
  .strictObject({
    ...flowShape,
    status: FlowStatusSchema.default('draft'),
    priority: FlowPrioritySchema.default('normal'),
    description: z.string().optional(),
    preconditions: z.array(z.string().min(1)).default([]),
    steps: z.array(FlowStepSchema).min(1),
    source: FlowSourceSchema.optional(),
    approval: ApprovalSchema.optional(),
  })
  .superRefine((file, ctx) => {
    checkFlow(file, ctx);
    const ids = new Set(file.steps.map((s) => s.id));
    for (const id of file.approval?.approved_risky_steps ?? []) {
      if (!ids.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['approval', 'approved_risky_steps'],
          message: `unknown step id "${id}"`,
        });
      }
    }
  });
export type FlowFile = z.infer<typeof FlowFileSchema>;

export const HASH_PREFIX = 'v1:sha256:';

interface Content {
  persona: string;
  kind: 'flow' | 'login';
  preconditions: string[];
  steps: { id: string; do: string; expect: string[] }[];
}

/**
 * Hash of what the user approves: the persona, the kind, the preconditions and the steps with their
 * expectations. Names, priority, description and source can change without a new approval. The
 * canonical form fixes key order and trims strings, so formatting changes don't matter.
 */
export function contentHash(flow: Content): string {
  const canonical = JSON.stringify({
    persona: flow.persona,
    kind: flow.kind,
    preconditions: flow.preconditions.map((s) => s.trim()),
    steps: flow.steps.map((s) => ({
      id: s.id,
      do: s.do.trim(),
      expect: s.expect.map((e) => e.trim()),
    })),
  });
  return HASH_PREFIX + createHash('sha256').update(canonical).digest('hex');
}

export type StatusReason = 'edited_after_approval' | 'no_approval';

export interface EffectiveStatus {
  status: FlowStatus;
  /** Why a flow that says it's approved is treated as a draft. */
  reason?: StatusReason;
}

/**
 * The status that counts. A flow that claims to be approved, active or stale is only that while its
 * approval matches its current content; otherwise it's a draft (ADR-0021).
 */
export function effectiveStatus(flow: FlowFile): EffectiveStatus {
  if (flow.status === 'draft') return { status: 'draft' };
  if (!flow.approval) return { status: 'draft', reason: 'no_approval' };
  if (flow.approval.content_hash !== contentHash(flow)) {
    return { status: 'draft', reason: 'edited_after_approval' };
  }
  return { status: flow.status };
}

export const REASON_TEXT: Record<StatusReason, string> = {
  edited_after_approval:
    'its steps or expectations were edited after the user approved it, so it needs a new approval',
  no_approval: 'it has no approval on record',
};
