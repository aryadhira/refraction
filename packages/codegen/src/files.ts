import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Recording } from '@refraction/core';
import { generateConfig, generateSpec, PATHS, specFileName } from './spec';

export interface WrittenFiles {
  recording: string;
  spec: string;
  config: string;
}

async function write(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, 'utf8');
}

/** Write the recording (source of truth), its spec, and the Playwright config into a project. */
export async function writeFlowFiles(projectDir: string, rec: Recording): Promise<WrittenFiles> {
  const recording = join(projectDir, PATHS.recordingsDir, `${rec.flow.id}.json`);
  const spec = join(projectDir, PATHS.testsDir, specFileName(rec));
  const config = join(projectDir, PATHS.config);
  await write(recording, `${JSON.stringify(rec, null, 2)}\n`);
  await write(spec, generateSpec(rec));
  await write(
    config,
    generateConfig({ baseURL: rec.base_url, testIdAttribute: rec.test_id_attribute }),
  );
  return { recording, spec, config };
}
