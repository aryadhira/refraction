import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyRun, describeResetFailure, pruneRuns, type RunOutcome, runReset } from '../src';

const node = (script: string) => `"${process.execPath}" -e "${script}"`;

describe('runReset', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-reset-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('reports success, the exit code and what the command printed', async () => {
    const r = await runReset(node("console.log('seeded 3 rows')"), { cwd: dir });
    expect(r).toMatchObject({ ran: true, ok: true, exit_code: 0 });
    expect(r.output_tail).toBe('seeded 3 rows');
    expect(r.timed_out).toBeUndefined();
    expect(r.duration_ms).toBeGreaterThanOrEqual(0);
  });

  it('runs from the given folder', async () => {
    const r = await runReset(node('console.log(process.cwd())'), { cwd: dir });
    expect(realpathSync(r.output_tail ?? '')).toBe(realpathSync(dir));
  });

  it('a non-zero exit is a failure, with the stderr text', async () => {
    const r = await runReset(node("console.error('no database'); process.exit(3)"), { cwd: dir });
    expect(r).toMatchObject({ ok: false, exit_code: 3 });
    expect(r.output_tail).toContain('no database');
  });

  it('a command that does not exist fails instead of throwing', async () => {
    const r = await runReset('definitely-not-a-command-xyz', { cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.exit_code).not.toBe(0);
  });

  it('keeps only the end of a long output', async () => {
    const r = await runReset(node("process.stdout.write('x'.repeat(30000) + 'THE END')"), {
      cwd: dir,
      maxOutput: 100,
    });
    expect(r.ok).toBe(true);
    expect((r.output_tail ?? '').length).toBeLessThanOrEqual(100);
    expect(r.output_tail).toMatch(/THE END$/);
  });

  it.skipIf(process.platform === 'win32')(
    'stops a command that hangs, and what it started, after the timeout',
    async () => {
      const marker = join(dir, 'still-alive');
      // The shell starts node, node waits and then writes a file: killing only the shell would not stop it.
      const script = `setTimeout(() => require('fs').writeFileSync('${marker}', 'x'), 2500)`;
      const started = Date.now();
      const r = await runReset(node(script), { cwd: dir, timeoutMs: 400 });
      expect(r).toMatchObject({ ran: true, ok: false, timed_out: true });
      expect(Date.now() - started).toBeLessThan(2500);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      expect(existsSync(marker)).toBe(false);
    },
    15_000,
  );

  it('describes a failure in one readable block', () => {
    expect(
      describeResetFailure('npm run seed', {
        ran: true,
        ok: false,
        exit_code: 1,
        output_tail: 'a\nb\nc',
      }),
    ).toBe('`npm run seed` exited with 1:\na\nb\nc');
    expect(
      describeResetFailure('slow', {
        ran: true,
        ok: false,
        exit_code: null,
        timed_out: true,
        duration_ms: 120000,
      }),
    ).toBe('`slow` timed out after 120 seconds');
  });
});

describe('classifyRun with a failed reset', () => {
  it('makes every flow env and quotes the command output, without any test result', () => {
    const outcome: RunOutcome = {
      runId: 'r1',
      runDir: '/p/.refraction/runs/r1',
      startedAt: '2026-11-25T10:00:00.000Z',
      durationMs: 1,
      preflight: { ok: true },
      reset: { ran: true, ok: false, exit_code: 2 },
      resetError: '`npm run seed` exited with 2:\nconnection refused',
      exitCode: null,
      tests: [],
      globalErrors: [],
      stderr: '',
    };
    const out = classifyRun(outcome, [{ id: 'a', persona: 'admin' }, { id: 'b' }]);
    expect(out.flows.map((f) => f.class)).toEqual(['env', 'env']);
    expect(out.flows[0]?.reason).toMatch(
      /reset command failed.*nothing was run.*connection refused/s,
    );
  });
});

describe('pruneRuns', () => {
  let dir: string;
  const runs = () => join(dir, '.refraction/runs');
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `20261125-10000${i}-ab1${i}`);

  async function makeRun(id: string, withRunJson = true) {
    await mkdir(join(runs(), id, 'evidence'), { recursive: true });
    await writeFile(join(runs(), id, 'evidence', 'x.json'), '{}');
    if (withRunJson) await writeFile(join(runs(), id, 'run.json'), '{}');
  }
  const remaining = async () => (await readdir(runs())).sort();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'refraction-prune-'));
    await mkdir(runs(), { recursive: true });
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('keeps the newest N and deletes the rest', async () => {
    for (const id of ids(5)) await makeRun(id);
    const removed = await pruneRuns(dir, 2, ids(5)[4]);
    expect(removed.sort()).toEqual(ids(5).slice(0, 3));
    expect(await remaining()).toEqual(ids(5).slice(3));
  });

  it('never deletes the run that was just made, even when it is not among the newest', async () => {
    for (const id of ids(4)) await makeRun(id);
    await pruneRuns(dir, 1, ids(4)[0]);
    expect(await remaining()).toEqual([ids(4)[0], ids(4)[3]].sort());
  });

  it('does nothing with fewer runs than the limit, or with no runs folder', async () => {
    await makeRun(ids(1)[0] as string);
    expect(await pruneRuns(dir, 20)).toEqual([]);
    await rm(runs(), { recursive: true });
    expect(await pruneRuns(dir, 20)).toEqual([]);
  });

  it('leaves alone what is not a run: adhoc, look-alikes, files, folders without run.json', async () => {
    for (const id of ids(3)) await makeRun(id);
    await makeRun('adhoc');
    await makeRun('20261125-100000-ZZZZ'); // right shape, wrong characters
    await makeRun('notes-from-me');
    await makeRun('20261124-090000-0000', false); // a run id, but no run.json: not ours to delete
    await writeFile(join(runs(), '20261123-080000-1111'), 'a file, not a folder');
    await pruneRuns(dir, 1);
    const left = await remaining();
    for (const keep of [
      'adhoc',
      '20261125-100000-ZZZZ',
      'notes-from-me',
      '20261124-090000-0000',
      '20261123-080000-1111',
    ]) {
      expect(left, keep).toContain(keep);
    }
    expect(left.filter((n) => /^20261125-10000\d-ab1\d$/.test(n))).toEqual([ids(3)[2]]);
  });

  it.skipIf(process.platform === 'win32')(
    'does not follow a symlink that looks like a run',
    async () => {
      const outside = await mkdtemp(join(tmpdir(), 'refraction-outside-'));
      await writeFile(join(outside, 'run.json'), '{}');
      await writeFile(join(outside, 'precious.txt'), 'keep me');
      await symlink(outside, join(runs(), '20200101-000000-dead'));
      for (const id of ids(3)) await makeRun(id);
      await pruneRuns(dir, 1);
      expect(existsSync(join(outside, 'precious.txt'))).toBe(true);
      expect(existsSync(join(outside, 'run.json'))).toBe(true);
      await rm(outside, { recursive: true, force: true });
    },
  );

  it('keeps at least one run whatever the limit says', async () => {
    for (const id of ids(3)) await makeRun(id);
    await pruneRuns(dir, 0);
    expect(await remaining()).toEqual([ids(3)[2]]);
  });
});
