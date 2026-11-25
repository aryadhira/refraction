import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  approveFlow,
  FlowSaveInputSchema,
  GuardrailBlockedError,
  saveFlow,
  writeFlow,
} from '@refraction/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Recorder } from '../src/recording-state';

const approvedLogin = () =>
  approveFlow(
    saveFlow(
      undefined,
      FlowSaveInputSchema.parse({
        id: '_login.admin',
        name: 'Admin logs in',
        persona: 'admin',
        kind: 'login',
        steps: [{ id: 's1', do: 'Sign in' }],
      }),
    ).file,
    { via: 'chat', user_said: 'yes' },
  );

describe('Recorder.start layer 1', () => {
  let dir: string;
  const saved = process.env.REFRACTION_PROJECT_DIR;

  const project = async (base_url: string, guardrails = '') => {
    await writeFlow(dir, approvedLogin());
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(
      join(dir, '.refraction/config.yaml'),
      `version: 1\nproject: t\nbase_url: ${base_url}\npersonas:\n  admin: {}\n${guardrails}`,
    );
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-rec-'));
    process.env.REFRACTION_PROJECT_DIR = dir;
  });
  afterEach(async () => {
    if (saved === undefined) delete process.env.REFRACTION_PROJECT_DIR;
    else process.env.REFRACTION_PROJECT_DIR = saved;
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses a base_url on a host that is not allowed, before any browser starts', async () => {
    await project('https://shop.example.com');
    const err = await new Recorder().start('_login.admin').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GuardrailBlockedError);
    expect((err as Error).message).toMatch(/allowed_hosts/);
  });

  it('reports a config typo instead of silently ignoring it', async () => {
    await project('http://localhost:3000', 'guardrails:\n  allowed_host: [shop.example.com]\n');
    await expect(new Recorder().start('_login.admin')).rejects.toThrow(/allowed_host/);
  });
});
