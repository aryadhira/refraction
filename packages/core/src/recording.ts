import { z } from 'zod';
import { FlowSchema, StepIdSchema } from './flow';
import { SecretFieldSchema } from './secrets';

export const ActionKindSchema = z.enum([
  'navigate',
  'click',
  'fill',
  'select',
  'check',
  'uncheck',
  'press',
]);
export type ActionKind = z.infer<typeof ActionKindSchema>;

export const ExpectKindSchema = z.enum(['visible', 'hidden', 'text', 'value', 'url', 'count']);
export type ExpectKind = z.infer<typeof ExpectKindSchema>;

export const LocatorQualitySchema = z.object({
  fragile: z.boolean(),
  reasons: z.array(z.string()),
});

export const RecordedActionSchema = z.object({
  type: z.literal('action'),
  step_id: StepIdSchema,
  action: ActionKindSchema,
  /** Normalized Playwright locator code, e.g. `getByRole('button', { name: 'Save' })`. */
  locator: z.string().optional(),
  /** For `navigate`: a path relative to base_url. */
  url: z.string().optional(),
  /** Literal value for fill/select/press. Never a secret. */
  value: z.string().optional(),
  /** For secret fills: which persona field to read from env at run time. */
  secret: SecretFieldSchema.optional(),
  quality: LocatorQualitySchema.optional(),
});

export const RecordedExpectSchema = z.object({
  type: z.literal('expect'),
  step_id: StepIdSchema,
  kind: ExpectKindSchema,
  locator: z.string().optional(),
  expected: z.union([z.string(), z.number()]).optional(),
  quality: LocatorQualitySchema.optional(),
});

/**
 * A dialog the user allowed Refraction to accept: it appears while an approved risky action runs
 * (ADR-0023). It precedes that action's entry, which is the order replay needs: the handler must
 * exist before the click. Every other dialog is dismissed and not recorded.
 */
export const RecordedDialogSchema = z.object({
  type: z.literal('dialog'),
  step_id: StepIdSchema,
  action: z.literal('accept'),
  message: z.string(),
});

export const RecordingEntrySchema = z.discriminatedUnion('type', [
  RecordedActionSchema,
  RecordedExpectSchema,
  RecordedDialogSchema,
]);

/** A risky action the user approved and Refraction performed while recording. */
export const RiskyActionSchema = z.object({
  step_id: StepIdSchema,
  /** The element, as the guardrail described it (role and text). */
  target: z.string(),
});
export type RiskyAction = z.infer<typeof RiskyActionSchema>;

export const RecordingSchema = z.object({
  version: z.literal(1),
  flow: FlowSchema,
  /** Content hash of the flow file this was recorded from (ADR-0022). */
  flow_hash: z.string(),
  /** Risky actions performed under a user approval, so they can be reviewed. */
  risky_actions: z.array(RiskyActionSchema).default([]),
  base_url: z.url(),
  test_id_attribute: z.string(),
  recorded_at: z.iso.datetime(),
  entries: z.array(RecordingEntrySchema),
});

export type RecordedAction = z.infer<typeof RecordedActionSchema>;
export type RecordedExpect = z.infer<typeof RecordedExpectSchema>;
export type RecordedDialog = z.infer<typeof RecordedDialogSchema>;
export type RecordingEntry = z.infer<typeof RecordingEntrySchema>;
export type Recording = z.infer<typeof RecordingSchema>;
