import { z } from 'zod';

/** Persona names are lower snake case; they map to REFRACTION_<NAME>_<FIELD> env vars. */
export const PersonaNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'persona names must be lower snake case, e.g. "admin"');

export const PersonaSchema = z.object({
  description: z.string().optional(),
});

export const BrowserConfigSchema = z.object({
  /** Show the browser window while recording (runs are always headless). */
  headed_record: z.boolean().default(true),
  /** Attribute used by getByTestId; must match at record and run time (ADR-0017). */
  test_id_attribute: z.string().min(1).default('data-testid'),
});

/**
 * Guardrail settings (ADR-0009). Only the user can loosen guardrails, through this file. The
 * object is strict: a typo must not silently drop a safety setting.
 */
export const GuardrailsConfigSchema = z.strictObject({
  /** Hosts allowed besides localhost, 127.0.0.1, ::1, *.localhost, *.local and *.test. */
  allowed_hosts: z.array(z.string().min(1)).default([]),
  /** Extra words that make a button or form risky (added to the built-in English/Indonesian list). */
  extra_risky_keywords: z.array(z.string().min(1)).default([]),
  /** Hosts exempt from the network rules (for example a sandbox payment API). */
  network_allow: z.array(z.string().min(1)).default([]),
});

/** Limits for `refraction_explore` (layer 4). */
export const ExploreConfigSchema = z.strictObject({
  max_pages: z.number().int().min(1).max(200).default(30),
  max_depth: z.number().int().min(0).max(10).default(4),
  max_seconds: z.number().int().min(10).max(3600).default(300),
});

/** How runs behave. Retries are what makes a flaky flow visible: failed, then passed. */
export const RunConfigSchema = z.strictObject({
  retries: z.number().int().min(0).max(3).default(1),
  /** How many runs to keep in `.refraction/runs/`; older ones are deleted after each run. */
  keep_runs: z.number().int().min(1).max(200).default(20),
});

export const ConfigSchema = z.strictObject({
  version: z.literal(1),
  project: z.string().min(1),
  base_url: z.url(),
  /**
   * A shell command that puts the app's data back to a known state, run from the project root by
   * the user's shell. It comes from this file only, never from tool input (ADR-0027).
   */
  reset_command: z.string().min(1).optional(),
  personas: z
    .record(PersonaNameSchema, PersonaSchema)
    .refine((p) => Object.keys(p).length > 0, 'define at least one persona'),
  browser: BrowserConfigSchema.prefault({}),
  guardrails: GuardrailsConfigSchema.prefault({}),
  explore: ExploreConfigSchema.prefault({}),
  run: RunConfigSchema.prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;
export type BrowserConfig = z.infer<typeof BrowserConfigSchema>;
export type GuardrailsConfig = z.infer<typeof GuardrailsConfigSchema>;
export type ExploreConfig = z.infer<typeof ExploreConfigSchema>;
export type RunConfig = z.infer<typeof RunConfigSchema>;
