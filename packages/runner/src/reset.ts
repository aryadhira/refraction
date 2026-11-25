import { spawn } from 'node:child_process';
import type { ResetResult } from '@refraction/core';

export const RESET_TIMEOUT_MS = 2 * 60_000;
export const RESET_OUTPUT_BYTES = 8 * 1024;

export interface ResetOptions {
  cwd: string;
  timeoutMs?: number;
  /** How much of the end of the output to keep. */
  maxOutput?: number;
  env?: Record<string, string | undefined>;
}

/** Stop the command and everything it started, not only the shell that ran it. */
function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      // The child leads its own process group (detached), so a negative pid reaches its children.
      process.kill(-pid, 'SIGKILL');
    }
  } catch {
    // already gone
  }
}

/**
 * Run the project's `reset_command` with the user's shell from `cwd` (ADR-0027). The command comes
 * from `.refraction/config.yaml`, never from tool input. It is stopped after the timeout, and only
 * the end of its output is kept.
 */
export function runReset(command: string, opts: ResetOptions): Promise<ResetResult> {
  const started = Date.now();
  const max = opts.maxOutput ?? RESET_OUTPUT_BYTES;
  const timeout = opts.timeoutMs ?? RESET_TIMEOUT_MS;

  return new Promise((resolve) => {
    let output = '';
    let timedOut = false;
    let settled = false;
    const finish = (exitCode: number | null, extra = ''): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      resolve({
        ran: true,
        ok: exitCode === 0 && !timedOut,
        exit_code: exitCode,
        ...(timedOut ? { timed_out: true } : {}),
        output_tail: (output + extra).slice(-max).trim(),
        duration_ms: Date.now() - started,
      });
    };

    const child = spawn(command, {
      cwd: opts.cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: { ...process.env, ...opts.env },
    });
    const collect = (d: Buffer): void => {
      output = (output + d.toString()).slice(-max);
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);

    let grace: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      // If something still holds the pipes open, do not wait for it.
      grace = setTimeout(() => finish(null), 2000);
    }, timeout);

    child.on('error', (e) => finish(null, `\n${e.message}`));
    child.on('close', (code) => finish(code));
  });
}

/** One line for a failed reset, for the run result and the agent. */
export function describeResetFailure(command: string, r: ResetResult): string {
  const how = r.timed_out
    ? `timed out after ${Math.round((r.duration_ms ?? 0) / 1000)} seconds`
    : `exited with ${r.exit_code ?? 'no exit code'}`;
  const tail = (r.output_tail ?? '').split('\n').slice(-6).join('\n').trim();
  return `\`${command}\` ${how}${tail ? `:\n${tail}` : ''}`;
}
