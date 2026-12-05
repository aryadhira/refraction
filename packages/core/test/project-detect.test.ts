import { describe, expect, it } from 'vitest';
import { commandsFor, detectProject, portInScript } from '../src';

const detect = (
  deps: Record<string, string>,
  scripts: Record<string, string> = {},
  files: string[] = [],
) =>
  detectProject({
    packageJson: { name: 'shop', devDependencies: deps, scripts },
    files,
    folderName: 'shop-folder',
  });

describe('detectProject: frameworks and their ports', () => {
  it.each([
    [{ next: '15' }, 'nextjs', [3000]],
    [{ nuxt: '3' }, 'nuxt', [3000]],
    [{ '@remix-run/dev': '2', vite: '6' }, 'remix', [5173, 3000]],
    [{ '@sveltejs/kit': '2', vite: '6' }, 'sveltekit', [5173]],
    [{ astro: '5' }, 'astro', [4321]],
    [{ '@angular/core': '19' }, 'angular', [4200]],
    [{ gatsby: '5' }, 'gatsby', [8000]],
    [{ 'react-scripts': '5' }, 'cra', [3000]],
    [{ vite: '6', react: '19' }, 'vite', [5173]],
  ])('%j is %s on %j', (deps, id, ports) => {
    const d = detect(deps);
    expect(d.framework?.id).toBe(id);
    expect(d.candidatePorts).toEqual(ports);
  });

  it('the port in the dev script comes first', () => {
    expect(detect({ vite: '6' }, { dev: 'vite --port 4000' }).candidatePorts).toEqual([4000, 5173]);
    expect(detect({ next: '15' }, { dev: 'next dev -p 3100' }).candidatePorts).toEqual([
      3100, 3000,
    ]);
    expect(detect({ next: '15' }, { dev: 'next dev -p 3000' }).candidatePorts).toEqual([3000]);
  });

  it('without a framework, the script port or the common dev ports', () => {
    expect(detect({ express: '5' }, { dev: 'PORT=4100 node server.js' }).candidatePorts).toEqual([
      4100,
    ]);
    expect(detect({ express: '5' }).candidatePorts).toEqual([3000, 5173, 8080, 8000, 4321, 4200]);
    expect(detect({ express: '5' }).framework).toBeUndefined();
  });

  it('picks the dev script, then start, serve or develop', () => {
    expect(detect({}, { start: 'node x', dev: 'vite' }).devScript).toEqual({
      name: 'dev',
      command: 'vite',
    });
    expect(detect({}, { start: 'react-scripts start' }).devScript?.name).toBe('start');
    expect(detect({}, { build: 'tsc' }).devScript).toBeUndefined();
  });
});

describe('detectProject: everything else', () => {
  it.each([
    [['pnpm-lock.yaml'], 'pnpm'],
    [['yarn.lock'], 'yarn'],
    [['bun.lockb'], 'bun'],
    [['bun.lock'], 'bun'],
    [['package-lock.json'], 'npm'],
    [[], 'npm'],
  ])('lockfiles %j mean %s', (files, pm) => {
    expect(detect({}, {}, files).packageManager).toBe(pm);
  });

  it('names the project from package.json without its scope, else from the folder', () => {
    expect(
      detectProject({ packageJson: { name: '@acme/shop' }, files: [], folderName: 'x' }).name,
    ).toBe('shop');
    expect(detectProject({ files: [], folderName: 'my-django-app' }).name).toBe('my-django-app');
  });

  it('works without a package.json at all (Laravel, Django)', () => {
    const d = detectProject({ files: ['manage.py'], folderName: 'site' });
    expect(d).toMatchObject({
      hasPackageJson: false,
      packageManager: 'npm',
      listsPlaywrightTest: false,
    });
    expect(d.framework).toBeUndefined();
    expect(d.devScript).toBeUndefined();
  });

  it('notices whether @playwright/test is listed', () => {
    expect(detect({ '@playwright/test': '1.65.1' }).listsPlaywrightTest).toBe(true);
    expect(detect({ playwright: '1.65.1' }).listsPlaywrightTest).toBe(false);
  });
});

describe('portInScript and commandsFor', () => {
  it.each([
    ['vite --port 4000', 4000],
    ['vite --port=4001', 4001],
    ['next dev -p 4002', 4002],
    ['next dev -p4003', 4003],
    ['PORT=4004 react-scripts start', 4004],
    ['astro dev', undefined],
    ['node server.js --pretty', undefined],
    ['vite --port 99999', undefined],
  ])('%s → %s', (script, port) => {
    expect(portInScript(script)).toBe(port);
  });

  it('writes commands for each package manager', () => {
    expect(commandsFor('npm')).toMatchObject({});
    const cases = {
      npm: [
        'npm run dev',
        'npm install --save-dev @playwright/test',
        'npx playwright install chromium',
      ],
      pnpm: ['pnpm dev', 'pnpm add -D @playwright/test', 'pnpm exec playwright install chromium'],
      yarn: ['yarn dev', 'yarn add -D @playwright/test', 'yarn playwright install chromium'],
      bun: ['bun run dev', 'bun add -d @playwright/test', 'bunx playwright install chromium'],
    } as const;
    for (const [pm, [run, add, exec]] of Object.entries(cases)) {
      const c = commandsFor(pm as keyof typeof cases);
      expect([
        c.run('dev'),
        c.addDev('@playwright/test'),
        c.exec('playwright install chromium'),
      ]).toEqual([run, add, exec]);
    }
  });
});
