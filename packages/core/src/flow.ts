import { z } from 'zod';
import { PersonaNameSchema } from './config';

export const StepIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'step ids are short identifiers, e.g. "s1"');

export const FlowStepSchema = z.object({
  id: StepIdSchema,
  /** What the user does, in plain language. */
  do: z.string().min(1),
  /** Expected outcomes, in plain language. */
  expect: z.array(z.string().min(1)).default([]),
});

/** Login flows are special flows named after their persona (ADR-0018). */
export function loginFlowId(persona: string): string {
  return `_login.${persona}`;
}

export const FlowSchema = z
  .object({
    id: z
      .string()
      .regex(/^_?[a-z0-9][a-z0-9._-]*$/, 'flow ids are kebab case, e.g. "create-invoice"'),
    name: z.string().min(1),
    persona: PersonaNameSchema,
    kind: z.enum(['flow', 'login']).default('flow'),
    steps: z.array(FlowStepSchema).min(1),
  })
  .superRefine((flow, ctx) => {
    if (flow.kind === 'login' && flow.id !== loginFlowId(flow.persona)) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `login flows must have id "${loginFlowId(flow.persona)}"`,
      });
    }
    const ids = new Set<string>();
    for (const step of flow.steps) {
      if (ids.has(step.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps'],
          message: `duplicate step id "${step.id}"`,
        });
      }
      ids.add(step.id);
    }
  });

export type Flow = z.infer<typeof FlowSchema>;
export type FlowInput = z.input<typeof FlowSchema>;
export type FlowStep = z.infer<typeof FlowStepSchema>;
