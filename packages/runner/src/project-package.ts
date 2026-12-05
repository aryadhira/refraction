import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Where a package is installed for this project: the first `node_modules/<name>` walking up from the
 * project folder. Deliberately not `require.resolve`: Node also searches NODE_PATH (which pnpm sets
 * for scripts), so it can find Refraction's own copy instead of the project's and hide a missing
 * install. Returns the package's `package.json`, or undefined.
 */
export function findProjectPackage(projectDir: string, name: string): string | undefined {
  let dir = projectDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}
