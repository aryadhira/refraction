import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Evidence, EvidenceSchema } from '@refraction/core';

export const evidencePath = (runDir: string, flowId: string, retry: number): string =>
  join(runDir, 'evidence', `${flowId}.attempt${retry}.json`);

/** The evidence file the fixture wrote for one attempt, or undefined if there is none or it is unreadable. */
export async function readEvidence(
  runDir: string,
  flowId: string,
  retry: number,
): Promise<Evidence | undefined> {
  try {
    const parsed = EvidenceSchema.safeParse(
      JSON.parse(await readFile(evidencePath(runDir, flowId, retry), 'utf8')),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
