import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveFlow,
  deleteFlow,
  effectiveStatus,
  FLOWS_DIR,
  FlowSaveInputSchema,
  FlowStoreError,
  flowPath,
  listFlows,
  readFlow,
  saveFlow,
  writeFlow,
} from '../src';

const flow = (id = 'create-invoice') =>
  saveFlow(
    undefined,
    FlowSaveInputSchema.parse({
      id,
      name: 'Create an invoice',
      persona: 'admin',
      description: 'An admin creates an invoice.',
      preconditions: ['Customer "Acme Corp" exists'],
      steps: [
        {
          id: 's1',
          do: 'Open the Invoices page',
          expect: ['The page title "Invoices" is visible'],
        },
        { id: 's2', do: 'Click "New invoice"' },
      ],
      source: { generated_by: 'agent', derived_from: ['code:app/invoices/page.tsx'] },
    }),
  ).file;

describe('flow store', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-flows-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('writes and reads a flow back unchanged, approval included', async () => {
    const f = approveFlow(flow(), { via: 'chat', user_said: 'yes', approved_risky_steps: ['s2'] });
    const file = await writeFlow(dir, f);
    expect(file).toBe(join(dir, FLOWS_DIR, 'create-invoice.yaml'));
    expect(await readFlow(dir, 'create-invoice')).toEqual(f);
  });

  it('writes a readable file with a stable key order and a header', async () => {
    await writeFlow(dir, flow());
    const text = await readFile(join(dir, FLOWS_DIR, 'create-invoice.yaml'), 'utf8');
    expect(text.startsWith('# A user flow, in plain language.')).toBe(true);
    const keys = [...text.matchAll(/^([a-z_]+):/gm)].map((m) => m[1]);
    expect(keys).toEqual([
      'id',
      'name',
      'persona',
      'kind',
      'status',
      'priority',
      'description',
      'preconditions',
      'steps',
      'source',
    ]);
    expect(text).toContain('do: Open the Invoices page');
  });

  it('returns undefined for a flow that does not exist', async () => {
    expect(await readFlow(dir, 'nope')).toBeUndefined();
    expect(await listFlows(dir)).toEqual([]);
  });

  it('notices a hand edit: the flow is a draft again until it is re-approved', async () => {
    const f = approveFlow(flow(), { via: 'chat', user_said: 'yes' });
    const file = await writeFlow(dir, f);
    const text = await readFile(file, 'utf8');
    await writeFile(file, text.replace('Click "New invoice"', 'Click "Delete all invoices"'));
    const read = await readFlow(dir, 'create-invoice');
    expect(read?.status).toBe('approved');
    expect(effectiveStatus(read as NonNullable<typeof read>)).toEqual({
      status: 'draft',
      reason: 'edited_after_approval',
    });
  });

  it('lists flows sorted by id and lists a broken file with its error instead of failing', async () => {
    await writeFlow(dir, flow('b-flow'));
    await writeFlow(dir, flow('a-flow'));
    await writeFile(join(dir, FLOWS_DIR, 'c-broken.yaml'), 'id: [unclosed');
    await writeFile(join(dir, FLOWS_DIR, 'd-invalid.yaml'), 'id: d-invalid\nname: x\n');
    await writeFile(
      join(dir, FLOWS_DIR, 'e-mismatch.yaml'),
      await readFile(join(dir, FLOWS_DIR, 'a-flow.yaml'), 'utf8'),
    );
    await writeFile(join(dir, FLOWS_DIR, 'notes.txt'), 'ignored');
    const entries = await listFlows(dir);
    expect(entries.map((e) => e.id)).toEqual([
      'a-flow',
      'b-flow',
      'c-broken',
      'd-invalid',
      'e-mismatch',
    ]);
    expect(entries[0]?.flow?.id).toBe('a-flow');
    expect(entries[2]?.error).toMatch(/not valid YAML/);
    expect(entries[3]?.error).toMatch(/not a valid flow[\s\S]*persona/);
    expect(entries[4]?.error).toMatch(/file name says "e-mismatch"/);
  });

  it('readFlow throws a FlowStoreError for a broken file', async () => {
    await mkdir(join(dir, FLOWS_DIR), { recursive: true });
    await writeFile(join(dir, FLOWS_DIR, 'x.yaml'), ': : :');
    await expect(readFlow(dir, 'x')).rejects.toThrow(FlowStoreError);
  });

  it('deletes a flow file and reports whether there was one', async () => {
    await writeFlow(dir, flow());
    expect(await deleteFlow(dir, 'create-invoice')).toBe(true);
    expect(await deleteFlow(dir, 'create-invoice')).toBe(false);
    expect(await readdir(join(dir, FLOWS_DIR))).toEqual([]);
  });

  it('keeps login flow ids with dots and underscores as file names', async () => {
    const login = saveFlow(
      undefined,
      FlowSaveInputSchema.parse({
        id: '_login.admin',
        name: 'Admin logs in',
        persona: 'admin',
        kind: 'login',
        steps: [{ id: 's1', do: 'Sign in' }],
      }),
    ).file;
    expect(await writeFlow(dir, login)).toBe(join(dir, FLOWS_DIR, '_login.admin.yaml'));
    expect((await readFlow(dir, '_login.admin'))?.kind).toBe('login');
  });

  it.each(['../evil', '../../x', 'a/b', 'a\\b', '', '.hidden', '/etc/passwd', 'Upper'])(
    'refuses the id %j, which could leave the flows folder or is not an id',
    async (id) => {
      expect(() => flowPath(dir, id)).toThrow(FlowStoreError);
      await expect(readFlow(dir, id)).rejects.toThrow(FlowStoreError);
      await expect(deleteFlow(dir, id)).rejects.toThrow(FlowStoreError);
    },
  );

  it('leaves no temporary files behind', async () => {
    await writeFlow(dir, flow());
    await writeFlow(dir, flow());
    expect(await readdir(join(dir, FLOWS_DIR))).toEqual(['create-invoice.yaml']);
  });
});
