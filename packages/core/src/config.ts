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

export const ConfigSchema = z.object({
  version: z.literal(1),
  project: z.string().min(1),
  base_url: z.url(),
  personas: z
    .record(PersonaNameSchema, PersonaSchema)
    .refine((p) => Object.keys(p).length > 0, 'define at least one persona'),
  browser: BrowserConfigSchema.prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;
export type BrowserConfig = z.infer<typeof BrowserConfigSchema>;
