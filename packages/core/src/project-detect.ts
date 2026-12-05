/**
 * What `refraction_init` can tell about a project from its files alone (analysis 00007): the
 * framework, the package manager, the dev script and the URLs the dev server is likely on. These are
 * guesses; the probe (which URL answers) decides, and the user can always give `base_url`.
 */

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface PackageJson {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface DetectInput {
  packageJson?: PackageJson;
  /** File names in the project folder (not recursive). */
  files: readonly string[];
  folderName: string;
}

export interface Framework {
  id: string;
  label: string;
  /** The dev server's usual ports, most likely first. */
  ports: number[];
}

export interface DetectedProject {
  name: string;
  framework?: Framework;
  packageManager: PackageManager;
  /** The script that starts the dev server, if one was found. */
  devScript?: { name: string; command: string };
  /** Ports to probe, most likely first: the port in the dev script, then the framework's defaults. */
  candidatePorts: number[];
  hasPackageJson: boolean;
  /** Whether `@playwright/test` is listed in package.json (it may still not be installed). */
  listsPlaywrightTest: boolean;
}

/**
 * Most specific first: a Remix or SvelteKit app also depends on Vite. The ports are the frameworks'
 * documented defaults (general knowledge; the probe is what decides).
 */
const FRAMEWORKS: readonly (Framework & { deps: string[] })[] = [
  { id: 'nextjs', label: 'Next.js', deps: ['next'], ports: [3000] },
  { id: 'nuxt', label: 'Nuxt', deps: ['nuxt'], ports: [3000] },
  { id: 'remix', label: 'Remix', deps: ['@remix-run/dev'], ports: [5173, 3000] },
  { id: 'sveltekit', label: 'SvelteKit', deps: ['@sveltejs/kit'], ports: [5173] },
  { id: 'astro', label: 'Astro', deps: ['astro'], ports: [4321] },
  { id: 'angular', label: 'Angular', deps: ['@angular/core', '@angular/cli'], ports: [4200] },
  { id: 'gatsby', label: 'Gatsby', deps: ['gatsby'], ports: [8000] },
  { id: 'cra', label: 'Create React App', deps: ['react-scripts'], ports: [3000] },
  { id: 'vite', label: 'Vite', deps: ['vite'], ports: [5173] },
];

/** When nothing says which port: the common dev ports. */
const COMMON_PORTS = [3000, 5173, 8080, 8000, 4321, 4200];

const LOCKFILES: readonly [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];

const DEV_SCRIPTS = ['dev', 'start', 'serve', 'develop'];

/** `vite --port 4000`, `next dev -p 4000`, `PORT=4000 react-scripts start`, `--port=4000`. */
export function portInScript(command: string): number | undefined {
  const m = /(?:--port[=\s]+|(?:^|\s)-p[=\s]*|\bPORT=)(\d{2,5})\b/.exec(command) ?? undefined;
  const port = m ? Number(m[1]) : undefined;
  return port && port > 0 && port < 65536 ? port : undefined;
}

export function detectProject(input: DetectInput): DetectedProject {
  const pkg = input.packageJson;
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const framework = FRAMEWORKS.find((f) => f.deps.some((d) => d in deps));
  const packageManager = LOCKFILES.find(([file]) => input.files.includes(file))?.[1] ?? 'npm';
  const scriptName = DEV_SCRIPTS.find((s) => pkg?.scripts?.[s]);
  const devScript = scriptName
    ? { name: scriptName, command: pkg?.scripts?.[scriptName] ?? '' }
    : undefined;

  const ports: number[] = [];
  const fromScript = devScript ? portInScript(devScript.command) : undefined;
  if (fromScript) ports.push(fromScript);
  for (const p of framework?.ports ?? (fromScript ? [] : COMMON_PORTS)) {
    if (!ports.includes(p)) ports.push(p);
  }

  return {
    name: pkg?.name?.replace(/^@[^/]+\//, '') || input.folderName,
    ...(framework
      ? { framework: { id: framework.id, label: framework.label, ports: framework.ports } }
      : {}),
    packageManager,
    ...(devScript ? { devScript } : {}),
    candidatePorts: ports,
    hasPackageJson: pkg !== undefined,
    listsPlaywrightTest: '@playwright/test' in deps,
  };
}

/** Commands written the way this project's package manager expects them. */
export function commandsFor(pm: PackageManager) {
  return {
    run: (script: string) =>
      pm === 'npm' ? `npm run ${script}` : pm === 'bun' ? `bun run ${script}` : `${pm} ${script}`,
    addDev: (pkg: string) =>
      pm === 'npm'
        ? `npm install --save-dev ${pkg}`
        : pm === 'bun'
          ? `bun add -d ${pkg}`
          : `${pm} add -D ${pkg}`,
    exec: (cmd: string) =>
      pm === 'npm'
        ? `npx ${cmd}`
        : pm === 'pnpm'
          ? `pnpm exec ${cmd}`
          : pm === 'bun'
            ? `bunx ${cmd}`
            : `yarn ${cmd}`,
  };
}
