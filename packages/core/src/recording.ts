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

export const RecordingEntrySchema = z.discriminatedUnion('type', [
  RecordedActionSchema,
  RecordedExpectSchema,
]);

export const RecordingSchema = z.object({
  version: z.literal(1),
  flow: FlowSchema,
  base_url: z.url(),
  test_id_attribute: z.string(),
  recorded_at: z.iso.datetime(),
  entries: z.array(RecordingEntrySchema),
});

export type RecordedAction = z.infer<typeof RecordedActionSchema>;
export type RecordedExpect = z.infer<typeof RecordedExpectSchema>;
export type RecordingEntry = z.infer<typeof RecordingEntrySchema>;
export type Recording = z.infer<typeof RecordingSchema>;
