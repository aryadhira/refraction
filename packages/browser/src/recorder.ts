import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  type FlowInput,
  type Recording,
  type RecordingEntry,
  RecordingSchema,
  type RiskyAction,
} from '@refraction/core';

export function buildRecording(args: {
  flow: FlowInput;
  flowHash: string;
  riskyActions?: RiskyAction[];
  baseURL: string;
  testIdAttribute: string;
  entries: RecordingEntry[];
  now?: Date;
}): Recording {
  return RecordingSchema.parse({
    version: 1,
    flow: args.flow,
    flow_hash: args.flowHash,
    risky_actions: args.riskyActions ?? [],
    base_url: args.baseURL,
    test_id_attribute: args.testIdAttribute,
    recorded_at: (args.now ?? new Date()).toISOString(),
    entries: args.entries,
  });
}

/** Load `.env.refraction` from the project into process.env, if present (Node ≥ 21.7). */
export function loadProjectEnv(projectDir: string): boolean {
  const file = join(projectDir, '.env.refraction');
  if (!existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}
