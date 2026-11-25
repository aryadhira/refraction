import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { parse, stringify } from 'yaml';
import { flowShape } from './flow';
import { type FlowFile, FlowFileSchema } from './flow-file';

export const FLOWS_DIR = '.refraction/flows';

export class FlowStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowStoreError';
  }
}

/** Reject ids that could point outside the flows folder. */
function checkedId(id: string): string {
  const r = flowShape.id.safeParse(id);
  if (!r.success) throw new FlowStoreError(`"${id}" is not a valid flow id`);
  return r.data;
}

export function flowPath(projectDir: string, id: string): string {
  const dir = resolve(projectDir, FLOWS_DIR);
  const file = resolve(dir, `${checkedId(id)}.yaml`);
  if (!file.startsWith(dir + sep)) throw new FlowStoreError(`"${id}" is not a valid flow id`);
  return file;
}

const HEADER =
  '# A user flow, in plain language. Edit the steps freely: Refraction notices the change and asks\n' +
  '# the user to approve the flow again before it is recorded.\n';

/** Fixed key order so the files read well and diffs stay small. */
function toDocument(f: FlowFile): Record<string, unknown> {
  return {
    id: f.id,
    name: f.name,
    persona: f.persona,
    kind: f.kind,
    status: f.status,
    priority: f.priority,
    ...(f.description !== undefined ? { description: f.description } : {}),
    preconditions: f.preconditions,
    steps: f.steps.map((s) => ({ id: s.id, do: s.do, expect: s.expect })),
    ...(f.source ? { source: f.source } : {}),
    ...(f.approval ? { approval: f.approval } : {}),
  };
}

function parseFlow(text: string, where: string, expectedId: string): FlowFile {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (e) {
    throw new FlowStoreError(`${where} is not valid YAML: ${(e as Error).message.split('\n')[0]}`);
  }
  const r = FlowFileSchema.safeParse(raw);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new FlowStoreError(`${where} is not a valid flow:\n- ${issues.join('\n- ')}`);
  }
  if (r.data.id !== expectedId) {
    throw new FlowStoreError(
      `${where} has id "${r.data.id}", but its file name says "${expectedId}"`,
    );
  }
  return r.data;
}

/** The flow, or undefined if there is no such file. Throws FlowStoreError if it can't be read. */
export async function readFlow(projectDir: string, id: string): Promise<FlowFile | undefined> {
  const file = flowPath(projectDir, id);
  if (!existsSync(file)) return undefined;
  return parseFlow(await readFile(file, 'utf8'), `${FLOWS_DIR}/${id}.yaml`, id);
}

/** Write a flow (temporary file, then rename, so a crash never leaves half a file). */
export async function writeFlow(projectDir: string, flow: FlowFile): Promise<string> {
  const file = flowPath(projectDir, flow.id);
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, HEADER + stringify(toDocument(flow), { lineWidth: 0 }), 'utf8');
  await rename(tmp, file);
  return file;
}

export async function deleteFlow(projectDir: string, id: string): Promise<boolean> {
  const file = flowPath(projectDir, id);
  if (!existsSync(file)) return false;
  await rm(file);
  return true;
}

export type FlowListEntry =
  | { id: string; flow: FlowFile; error?: undefined }
  | { id: string; flow?: undefined; error: string };

/** Every flow file, sorted by id. A file that can't be read is listed with its error. */
export async function listFlows(projectDir: string): Promise<FlowListEntry[]> {
  const dir = join(projectDir, FLOWS_DIR);
  if (!existsSync(dir)) return [];
  const ids = (await readdir(dir))
    .filter((n) => n.endsWith('.yaml'))
    .map((n) => n.slice(0, -'.yaml'.length))
    .sort();
  const entries: FlowListEntry[] = [];
  for (const id of ids) {
    try {
      const flow = await readFlow(projectDir, id);
      if (flow) entries.push({ id, flow });
    } catch (e) {
      entries.push({ id, error: (e as Error).message });
    }
  }
  return entries;
}
