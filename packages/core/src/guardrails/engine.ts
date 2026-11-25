// The part of the guardrail engine that runs outside Refraction: bundled into the generated support
// file and into the in-page guard (ADR-0024, ADR-0025). Keep it free of `zod` and Node imports;
// a test checks the bundle.
export * from './actions';
export * from './decision';
export * from './describe';
export * from './hosts';
export * from './network';
export type { Guardrails } from './resolve';
