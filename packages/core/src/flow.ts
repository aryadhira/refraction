import { z } from 'zod';
import { PersonaNameSchema } from './config';

export const StepIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'step ids are short identifiers, e.g. "s1"')
  .describe('Short step id, e.g. "s1"');

export const FlowStepSchema = z.object({
  id: StepIdSchema,
  /** What the user does, in plain language. */
  do: z.string().min(1).describe('What the user does, in plain language'),
  /** Expected outcomes, in plain language. */
  expect: z
    .array(z.string().min(1))
    .default([])
    .describe('Expected outcomes, in plain language, taken from the code and the UI'),
});

/** Login flows are special flows named after their persona (ADR-0018). */
export function loginFlowId(persona: string): string {
  return `_login.${persona}`;
}

/** The fields every flow has, whether inline in a recording or in a flow file. */
export const flowShape = {
  id: z
    .string()
    .regex(/^_?[a-z0-9][a-z0-9._-]*$/, 'flow ids are kebab case, e.g. "create-invoice"')
    .describe('kebab-case id, or "_login.<persona>" for a login flow'),
  name: z.string().min(1).describe('Plain-language name, e.g. "Admin creates a draft invoice"'),
  persona: PersonaNameSchema.describe('Persona from .refraction/config.yaml, e.g. "admin"'),
  kind: z.enum(['flow', 'login']).default('flow').describe('"login" for the persona login flow'),
  steps: z.array(FlowStepSchema).min(1),
};

/** Cross-field rules shared by every schema that has the flow fields. */
export function checkFlow(
  flow: { id: string; persona: string; kind: 'flow' | 'login'; steps: { id: string }[] },
  ctx: z.RefinementCtx,
): void {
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
}

export const FlowSchema = z.object(flowShape).superRefine(checkFlow);

export type Flow = z.infer<typeof FlowSchema>;
export type FlowInput = z.input<typeof FlowSchema>;
export type FlowStep = z.infer<typeof FlowStepSchema>;
