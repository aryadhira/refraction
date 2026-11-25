import { loadConfig } from '@refraction/core';
import { describeResetFailure, runReset } from '@refraction/runner';

/**
 * `refraction_reset`: run the project's `reset_command` on demand (ADR-0027). The command comes from
 * `.refraction/config.yaml` and nowhere else; it is returned with the result so the user sees what ran.
 */
export async function resetTool(dir: string) {
  const config = await loadConfig(dir);
  if (!config.reset_command) {
    return {
      ran: false,
      message:
        'There is no reset_command in .refraction/config.yaml. Ask the user for a command that puts the app\'s data back to a known state (for example "npm run db:seed:test") and have them add it.',
    };
  }
  const r = await runReset(config.reset_command, { cwd: dir });
  return {
    ran: true,
    command: config.reset_command,
    ok: r.ok,
    exit_code: r.exit_code,
    ...(r.timed_out ? { timed_out: true } : {}),
    output_tail: r.output_tail,
    duration_ms: r.duration_ms,
    ...(r.ok ? {} : { error: describeResetFailure(config.reset_command, r) }),
  };
}

/** Before recording a normal flow, start from the state every run will start from. */
export async function resetForRecording(dir: string, command: string | undefined): Promise<void> {
  if (!command) return;
  const r = await runReset(command, { cwd: dir });
  if (!r.ok) {
    throw new Error(
      `The reset command failed, so recording did not start: ${describeResetFailure(command, r)}`,
    );
  }
}
