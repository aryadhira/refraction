import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { explore, loadProjectEnv } from '@refraction/browser';
import { authStatePath } from '@refraction/codegen';
import {
  assertBaseUrlAllowed,
  compactSiteMap,
  loadConfig,
  loginFlowId,
  resolveGuardrails,
} from '@refraction/core';
import { newRunId } from '@refraction/runner';

export const EXPLORE_DIR = '.refraction/explore';
const STAMPED = /^\d{8}-\d{6}-[0-9a-f]{4}\.json$/;

export interface ExploreArgs {
  persona?: string;
  start_path?: string;
  max_pages?: number;
}

/** Keep the newest `keep` crawls; `latest.json` and anything else stay. */
export async function pruneExploreFiles(dir: string, keep = 5): Promise<string[]> {
  const root = join(dir, EXPLORE_DIR);
  if (!existsSync(root)) return [];
  const files = (await readdir(root))
    .filter((f) => STAMPED.test(f))
    .sort()
    .reverse();
  const removed = files.slice(Math.max(1, keep));
  for (const f of removed) await rm(join(root, f), { force: true });
  return removed;
}

/**
 * `refraction_explore` (ADR-0029): crawl the running app, write the full data under
 * `.refraction/explore/`, and return the compact site map.
 */
export async function exploreTool(dir: string, args: ExploreArgs = {}) {
  const config = await loadConfig(dir);
  const guardrails = resolveGuardrails(config);
  assertBaseUrlAllowed(config.base_url, guardrails);
  const notes: string[] = [];

  let storageState: string | undefined;
  if (args.persona) {
    if (!config.personas[args.persona]) {
      throw new Error(
        `Unknown persona "${args.persona}". Configured: ${Object.keys(config.personas).join(', ')}`,
      );
    }
    storageState = join(dir, authStatePath(args.persona));
    if (!existsSync(storageState)) {
      throw new Error(
        `Persona "${args.persona}" is not signed in yet. Record its login flow "${loginFlowId(args.persona)}" first (refraction_check_env shows how), or explore without a persona.`,
      );
    }
  }
  // The persona's credentials are read so they can be redacted from what the crawl returns.
  loadProjectEnv(dir);

  const maxPages = Math.min(args.max_pages ?? config.explore.max_pages, config.explore.max_pages);
  if (args.max_pages && args.max_pages > config.explore.max_pages) {
    notes.push(
      `max_pages is capped at ${config.explore.max_pages} by explore.max_pages in the config.`,
    );
  }
  const result = await explore({
    guardrails,
    baseURL: config.base_url,
    ...(args.persona ? { persona: args.persona } : {}),
    storageState,
    env: process.env,
    startPath: args.start_path ?? '/',
    limits: {
      maxPages,
      maxDepth: config.explore.max_depth,
      maxSeconds: config.explore.max_seconds,
    },
    testIdAttribute: config.browser.test_id_attribute,
  });

  const root = join(dir, EXPLORE_DIR);
  await mkdir(root, { recursive: true });
  const text = `${JSON.stringify(result, null, 2)}\n`;
  const stamped = `${newRunId()}.json`;
  await writeFile(join(root, stamped), text);
  await writeFile(join(root, 'latest.json'), text);
  await pruneExploreFiles(dir);

  const latest = `${EXPLORE_DIR}/latest.json`;
  return {
    ...compactSiteMap(result, latest),
    ...(notes.length ? { notes } : {}),
    next_step:
      "Read the code behind these routes (forms, validation, what success looks like), then propose flows as drafts with refraction_flow_save and show them to the user. Risky controls are listed, never clicked; a flow that needs one needs the user's approval of that step.",
  };
}
