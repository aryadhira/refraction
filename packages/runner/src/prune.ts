import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { RUNS_DIR } from './run';

/** `YYYYMMDD-HHMMSS-<4 hex>`, what `newRunId` makes. */
export const RUN_ID_PATTERN = /^\d{8}-\d{6}-[0-9a-f]{4}$/;

/**
 * Keep the newest `keep` runs and delete the rest (ADR-0027). It deletes only real folders
 * directly under `.refraction/runs/` whose name is a run id **and** that contain a `run.json`, and
 * never `currentId`. Anything else, such as `adhoc` or a file you put there, stays. Returns the ids
 * that were removed.
 */
export async function pruneRuns(
  projectDir: string,
  keep: number,
  currentId?: string,
): Promise<string[]> {
  const root = join(projectDir, RUNS_DIR);
  if (!existsSync(root)) return [];
  const entries = await readdir(root, { withFileTypes: true });
  // A Dirent reports what the entry itself is: a symlink to a folder is not a directory here.
  const runs = entries
    .filter((e) => e.isDirectory() && RUN_ID_PATTERN.test(e.name))
    .filter((e) => existsSync(join(root, e.name, 'run.json')))
    .map((e) => e.name)
    .sort()
    .reverse();
  const keepSet = new Set(runs.slice(0, Math.max(1, keep)));
  if (currentId) keepSet.add(currentId);
  const removed: string[] = [];
  for (const id of runs) {
    if (keepSet.has(id)) continue;
    await rm(join(root, id), { recursive: true, force: true });
    removed.push(id);
  }
  return removed;
}
