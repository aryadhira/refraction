/**
 * Find the ref of an element in an AI snapshot by role and accessible name.
 * Used by tests and the simulated agent; real agents read the snapshot themselves.
 */
export function findRef(snapshot: string, role: string, name?: string): string {
  for (const line of snapshot.split('\n')) {
    const m = /^\s*- ([\w-]+)(?: "((?:[^"\\]|\\.)*)")?.*\[ref=(e\d+)\]/.exec(line);
    if (!m || m[1] !== role) continue;
    if (name !== undefined && m[2] !== name) continue;
    return m[3] as string;
  }
  throw new Error(`no ${role}${name ? ` "${name}"` : ''} in snapshot:\n${snapshot}`);
}
