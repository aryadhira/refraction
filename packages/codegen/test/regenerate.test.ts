import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  approveFlow,
  defaultGuardrails,
  FlowSaveInputSchema,
  type Recording,
  saveFlow,
  writeFlow,
} from '@refraction/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateSupportFile, regenerateProject, writeFlowFiles } from '../src';

const recording = (): Recording => ({
  version: 1,
  flow: {
    id: 'delete-order',
    name: 'Admin deletes order 7',
    persona: 'admin',
    kind: 'flow',
    steps: [
      { id: 's1', do: 'Open the Orders page', expect: [] },
      { id: 's2', do: 'Delete order 7', expect: [] },
    ],
  },
  flow_hash: 'v1:sha256:x',
  risky_actions: [{ step_id: 's2', target: 'button "Delete order 7"' }],
  base_url: 'http://localhost:5173',
  test_id_attribute: 'data-testid',
  recorded_at: '2026-11-25T00:00:00.000Z',
  entries: [
    { type: 'action', step_id: 's1', action: 'navigate', url: '/orders' },
    { type: 'dialog', step_id: 's2', action: 'accept', message: 'Delete order 7?' },
    {
      type: 'action',
      step_id: 's2',
      action: 'click',
      locator: "getByRole('button', { name: 'Delete order 7' })",
    },
  ],
});

const flowInput = () =>
  FlowSaveInputSchema.parse({
    id: 'delete-order',
    name: 'Admin deletes order 7',
    persona: 'admin',
    steps: [
      { id: 's1', do: 'Open the Orders page' },
      { id: 's2', do: 'Delete order 7' },
    ],
  });

describe('regenerateProject', () => {
  let dir: string;
  const spec = () => readFile(join(dir, 'tests/refraction/delete-order.spec.ts'), 'utf8');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-regen-'));
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      [
        'version: 1',
        'project: t',
        'base_url: http://localhost:5173',
        'personas:',
        '  admin: {}',
        'guardrails:',
        '  allowed_hosts: [staging.example.test]',
        'run:',
        '  retries: 2',
      ].join('\n'),
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const approvedFlow = (risky: string[]) =>
    approveFlow(saveFlow(undefined, flowInput()).file, {
      via: 'chat',
      user_said: 'yes',
      approved_risky_steps: risky,
    });

  it('writes the specs, the support file and the config from the recordings', async () => {
    await writeFlow(dir, approvedFlow(['s2']));
    await writeFlowFiles(dir, recording());
    const out = await regenerateProject(dir);
    expect(out.skipped).toEqual([]);
    expect(out.specs).toEqual([join(dir, 'tests/refraction/delete-order.spec.ts')]);
    expect(await spec()).toContain('approvedRisky: [\'button "Delete order 7"\']');
    expect(await readFile(out.config, 'utf8')).toContain('retries: 2,');
    const support = await readFile(out.support, 'utf8');
    expect(support).toContain('staging.example.test'); // guardrails from the config are baked in
    expect(support).toContain('export { refractionTest as test, refractionExpect as expect };');
  });

  it('is deterministic: a second run changes nothing', async () => {
    await writeFlow(dir, approvedFlow(['s2']));
    await writeFlowFiles(dir, recording());
    const first = [
      await spec(),
      await readFile(join(dir, 'tests/refraction/_refraction.ts'), 'utf8'),
    ];
    await regenerateProject(dir);
    expect([
      await spec(),
      await readFile(join(dir, 'tests/refraction/_refraction.ts'), 'utf8'),
    ]).toEqual(first);
  });

  it('allows no risky target once its step is taken out of the approval', async () => {
    await writeFlow(dir, approvedFlow(['s2']));
    await writeFlowFiles(dir, recording());
    expect(await spec()).toContain('approvedRisky');
    await writeFlow(dir, approvedFlow([]));
    await regenerateProject(dir);
    expect(await spec()).not.toContain('approvedRisky');
  });

  it('allows no risky target for a flow that was edited after approval', async () => {
    const flow = approvedFlow(['s2']);
    await writeFlow(dir, {
      ...flow,
      steps: flow.steps.map((s) => ({ ...s, do: `${s.do} and more` })),
    });
    await writeFlowFiles(dir, recording());
    expect(await spec()).not.toContain('approvedRisky');
  });

  it('allows no risky target when there is no flow file', async () => {
    await writeFlowFiles(dir, recording());
    expect(await spec()).not.toContain('approvedRisky');
  });

  it('moves an older generated spec to the current shape', async () => {
    await writeFlow(dir, approvedFlow([]));
    await writeFlowFiles(dir, recording());
    await writeFile(
      join(dir, 'tests/refraction/delete-order.spec.ts'),
      "import { test } from '@playwright/test';\ntest('old', async () => {});\n",
    );
    await regenerateProject(dir);
    const text = await spec();
    expect(text).toContain('// refraction-gen: 2');
    expect(text).toContain("from './_refraction'");
    expect(text).not.toContain('@playwright/test');
  });

  it('skips a recording it can not read and says why, without failing the rest', async () => {
    await writeFlow(dir, approvedFlow([]));
    await writeFlowFiles(dir, recording());
    await writeFile(join(dir, '.refraction/recordings/broken.json'), '{ "version": 1 }');
    const out = await regenerateProject(dir);
    expect(out.specs).toHaveLength(1);
    expect(out.skipped).toEqual([{ file: 'broken.json', error: expect.any(String) }]);
  });
});

describe('generateSupportFile', () => {
  it('is a TypeScript file with the fixture, the guard and the guardrails, and no Refraction imports', () => {
    const text = generateSupportFile(defaultGuardrails());
    expect(text.startsWith('// @ts-nocheck')).toBe(true);
    expect(text).toContain('// refraction-gen: 2');
    expect(text).toContain('const PAGE_GUARD = ');
    expect(text).toContain('const GUARDRAILS = ');
    expect(text).toContain('guardrails: GUARDRAILS,');
    expect(text).toContain('pageGuard: PAGE_GUARD,');
    const imports = [...text.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual(['@playwright/test', 'node:child_process', 'node:fs', 'node:path']);
    expect(text).toContain('const RESET_COMMAND = null;');
    expect(text).toContain('resetCommand: RESET_COMMAND');
    expect(text).not.toContain('@refraction/');
  });

  it('bakes the reset command in as data: quotes, backticks and template placeholders stay inert', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: hostile input on purpose
    const nasty = 'echo "a" && echo `id` && echo ${HOME}; node -e \'process.exit(0)\' \\ # \n done';
    const text = generateSupportFile(defaultGuardrails(), { resetCommand: nasty });
    const lines = text.split('\n').filter((l) => l.startsWith('const RESET_COMMAND = '));
    expect(lines).toHaveLength(1);
    // The line is one JSON string literal that reads back as exactly the command.
    expect(JSON.parse((lines[0] ?? '').slice('const RESET_COMMAND = '.length, -1))).toBe(nasty);
  });

  it('writes the reset command from the config into the support file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'refraction-regen-reset-'));
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      'version: 1\nproject: t\nbase_url: http://localhost:5173\npersonas:\n  admin: {}\nreset_command: npm run db:seed:test\n',
    );
    const out = await regenerateProject(dir);
    expect(await readFile(out.support, 'utf8')).toContain(
      'const RESET_COMMAND = "npm run db:seed:test";',
    );
    await rm(dir, { recursive: true, force: true });
  });
});
