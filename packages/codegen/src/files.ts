import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  effectiveStatus,
  type FlowFile,
  loadConfig,
  type Recording,
  RecordingSchema,
  readFlow,
  resolveGuardrails,
} from '@refraction/core';
import { generateConfig, generateSpec, PATHS, specFileNameFor } from './spec';
import { generateSupportFile } from './support';

export interface WrittenFiles {
  recording: string;
  spec: string;
  config: string;
  support: string;
}

async function write(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, 'utf8');
}

/** The recording is the source specs are regenerated from. */
export async function writeRecording(projectDir: string, rec: Recording): Promise<string> {
  const path = join(projectDir, PATHS.recordingsDir, `${rec.flow.id}.json`);
  await write(path, `${JSON.stringify(rec, null, 2)}\n`);
  return path;
}

/**
 * The risky targets a spec may click: those the recording performed under an approval whose step
 * the flow's current approval still lists. A flow that is effectively a draft allows none.
 */
export function approvedTargets(rec: Recording, flow: FlowFile | undefined): string[] {
  if (!flow || effectiveStatus(flow).status === 'draft') return [];
  const steps = new Set(flow.approval?.approved_risky_steps ?? []);
  return [...new Set(rec.risky_actions.filter((a) => steps.has(a.step_id)).map((a) => a.target))];
}

export interface Regenerated {
  specs: string[];
  config: string;
  support: string;
  /** Recordings that could not be read, with the reason. */
  skipped: { file: string; error: string }[];
}

/**
 * Rewrite everything Refraction generates from what the user owns: the config, every recording and
 * the flow approvals (ADR-0024). Deterministic, so running it again changes nothing. Called before
 * every run and after every recording; it also moves older specs to the current shape.
 */
export async function regenerateProject(projectDir: string): Promise<Regenerated> {
  const config = await loadConfig(projectDir);
  const guardrails = resolveGuardrails(config);
  const out: Regenerated = {
    specs: [],
    config: join(projectDir, PATHS.config),
    support: join(projectDir, PATHS.supportFile),
    skipped: [],
  };

  const dir = join(projectDir, PATHS.recordingsDir);
  const files = existsSync(dir)
    ? (await readdir(dir)).filter((f) => f.endsWith('.json')).sort()
    : [];
  for (const file of files) {
    try {
      const rec = RecordingSchema.parse(JSON.parse(await readFile(join(dir, file), 'utf8')));
      const flow = await readFlow(projectDir, rec.flow.id).catch(() => undefined);
      const spec = join(projectDir, PATHS.testsDir, specFileNameFor(rec.flow));
      await write(spec, generateSpec(rec, { approvedRisky: approvedTargets(rec, flow) }));
      out.specs.push(spec);
    } catch (e) {
      out.skipped.push({ file, error: (e as Error).message.split('\n')[0] ?? 'unreadable' });
    }
  }
  await write(
    out.config,
    generateConfig({
      baseURL: config.base_url,
      testIdAttribute: config.browser.test_id_attribute,
      retries: config.run.retries,
    }),
  );
  await write(out.support, generateSupportFile(guardrails, { resetCommand: config.reset_command }));
  return out;
}

/** Write a recording and regenerate the project around it. */
export async function writeFlowFiles(projectDir: string, rec: Recording): Promise<WrittenFiles> {
  const recording = await writeRecording(projectDir, rec);
  const regenerated = await regenerateProject(projectDir);
  return {
    recording,
    spec: join(projectDir, PATHS.testsDir, specFileNameFor(rec.flow)),
    config: regenerated.config,
    support: regenerated.support,
  };
}
