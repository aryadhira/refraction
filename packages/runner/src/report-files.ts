import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type Evidence,
  EvidenceSchema,
  listFlows,
  loadConfig,
  RunRecordSchema,
} from '@refraction/core';
import { type RenderedReport, type ReportFlowInfo, renderReport } from './html-report';
import { RUNS_DIR } from './run';

export interface WrittenReport extends Omit<RenderedReport, 'html'> {
  /** Path relative to the project. */
  path: string;
  bytes: number;
}

/**
 * Build `report.html` for a stored run: read `run.json`, the evidence of each flow, the flows in
 * plain language and the screenshots of the flows that did not pass (ADR-0027).
 */
export async function writeReport(projectDir: string, runId: string): Promise<WrittenReport> {
  const runDir = join(projectDir, RUNS_DIR, runId);
  const run = RunRecordSchema.parse(JSON.parse(await readFile(join(runDir, 'run.json'), 'utf8')));

  const flows = new Map<string, ReportFlowInfo>();
  for (const e of await listFlows(projectDir)) {
    if (e.flow) flows.set(e.id, { name: e.flow.name, steps: e.flow.steps });
  }

  const evidence = new Map<string, Evidence>();
  for (const f of run.flows) {
    if (!f.evidence.file) continue;
    try {
      const parsed = EvidenceSchema.safeParse(
        JSON.parse(await readFile(join(runDir, f.evidence.file), 'utf8')),
      );
      if (parsed.success) evidence.set(f.flow_id, parsed.data);
    } catch {
      // a missing or unreadable evidence file only means less detail
    }
  }

  const projectName = await loadConfig(projectDir)
    .then((c) => c.project)
    .catch(() => undefined);

  // Images are read one at a time, only for the screenshots the renderer asks for.
  const rendered = renderReport({
    run,
    projectName,
    flows,
    evidence,
    runDir: `${RUNS_DIR}/${runId}`,
    image: (rel) => {
      // Evidence paths come from files on disk: never read outside the run folder.
      if (rel.includes('..') || rel.startsWith('/') || rel.includes('\\')) return undefined;
      const file = join(runDir, rel);
      if (!existsSync(file)) return undefined;
      return readFileBase64(file);
    },
  });

  const path = `${RUNS_DIR}/${runId}/report.html`;
  await writeFile(join(projectDir, path), rendered.html, 'utf8');
  return {
    path,
    bytes: Buffer.byteLength(rendered.html),
    imagesEmbedded: rendered.imagesEmbedded,
    imagesOmitted: rendered.imagesOmitted,
  };
}

function readFileBase64(file: string): string | undefined {
  try {
    return readFileSync(file).toString('base64');
  } catch {
    return undefined;
  }
}
