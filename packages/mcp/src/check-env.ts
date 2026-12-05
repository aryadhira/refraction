import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import {
  assertBaseUrlAllowed,
  type Config,
  commandsFor,
  detectProject,
  effectiveStatus,
  type FlowFile,
  type FlowStatus,
  guardrailWarnings,
  listFlows,
  loadConfig,
  loginFlowId,
  type PackageJson,
  readFlow,
  resolveGuardrails,
  secretEnvName,
} from '@refraction/core';
import { findProjectPackage, preflight } from '@refraction/runner';
import { chromium } from 'playwright';
import { executeRun, latestRunId } from './runs';

/**
 * `refraction_check_env` (ADR-0028): everything that has to be true before a flow can be recorded
 * and run, checked in the order a new user runs into it. Each problem comes with the exact fix.
 * Credentials are only reported as set or not set; their values never leave this function.
 */

/** The generated support file uses WebSocket routing, which Playwright added in 1.48. */
export const MIN_PLAYWRIGHT = '1.48.0';

export interface CheckEnvArgs {
  persona?: string;
  try_login?: boolean;
}
export interface CheckEnvDeps {
  probe?: (url: string) => Promise<boolean>;
}

interface Check {
  id: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

export function versionAtLeast(version: string, min: string): boolean {
  const a = version.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  const b = min.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

async function readPackageJson(dir: string): Promise<PackageJson | undefined> {
  try {
    return JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as PackageJson;
  } catch {
    return undefined;
  }
}

/** Which secret names are set, from the environment and .env.refraction. Never the values. */
function setNames(dir: string): Set<string> {
  const values: Record<string, string | undefined> = {};
  const file = join(dir, '.env.refraction');
  if (existsSync(file)) {
    try {
      Object.assign(values, parseEnv(readFileSync(file, 'utf8')));
    } catch {
      // an unreadable file sets nothing
    }
  }
  // Like the generated config: variables already in the environment win over the file.
  for (const [k, v] of Object.entries(process.env)) if (k.startsWith('REFRACTION_')) values[k] = v;
  return new Set(
    Object.entries(values)
      .filter(([, v]) => (v ?? '').trim() !== '')
      .map(([k]) => k),
  );
}

function refractionPlaywrightVersion(): string {
  try {
    return (createRequire(import.meta.url)('playwright/package.json') as { version: string })
      .version;
  } catch {
    return 'unknown';
  }
}

export async function checkEnvTool(dir: string, args: CheckEnvArgs = {}, deps: CheckEnvDeps = {}) {
  const probe = deps.probe ?? (async (u: string) => (await preflight(u, 3000)).ok);
  const checks: Check[] = [];
  const add = (c: Check) => {
    checks.push(c);
    return c.ok;
  };
  const pkg = await readPackageJson(dir);
  const project = detectProject({ packageJson: pkg, files: [], folderName: 'project' });
  const cmd = commandsFor(
    existsSync(join(dir, 'pnpm-lock.yaml'))
      ? 'pnpm'
      : existsSync(join(dir, 'yarn.lock'))
        ? 'yarn'
        : existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb'))
          ? 'bun'
          : 'npm',
  );

  // 1. Config.
  let config: Config;
  try {
    config = await loadConfig(dir);
    add({ id: 'config', ok: true, detail: '.refraction/config.yaml is valid' });
  } catch (e) {
    add({
      id: 'config',
      ok: false,
      detail: (e as Error).message,
      fix: existsSync(join(dir, '.refraction/config.yaml'))
        ? 'Fix the error in .refraction/config.yaml (with the user: it is their file).'
        : 'Call refraction_init.',
    });
    return result(checks, [], [], {});
  }

  // 2. The host is allowed (layer 1); warnings for hosts the user added.
  const guardrails = resolveGuardrails(config);
  const warnings = guardrailWarnings(guardrails);
  try {
    assertBaseUrlAllowed(config.base_url, guardrails);
    add({ id: 'host', ok: true, detail: `${config.base_url} is on an allowed host` });
  } catch (e) {
    add({
      id: 'host',
      ok: false,
      detail: (e as Error).message,
      fix: 'Only the user can allow another host, in guardrails.allowed_hosts, and only for a dev or test environment.',
    });
  }

  // 3. The dev server answers.
  const up = await probe(config.base_url);
  add({
    id: 'dev_server',
    ok: up,
    detail: up ? `${config.base_url} answers` : `nothing answers at ${config.base_url}`,
    ...(up
      ? {}
      : {
          fix: `Start the dev server${project.devScript ? ` with \`${cmd.run(project.devScript.name)}\`` : ''} so it answers at ${config.base_url}. Refraction does not start it.`,
        }),
  });

  // 4. Playwright's test runner, in the project (runs use the project's copy).
  let projectPlaywright: string | undefined;
  let projectVersion: string | undefined;
  // The project's own install, not whatever NODE_PATH points at (see findProjectPackage).
  projectPlaywright = findProjectPackage(dir, '@playwright/test');
  try {
    if (projectPlaywright) {
      projectVersion = (JSON.parse(readFileSync(projectPlaywright, 'utf8')) as { version: string })
        .version;
    }
  } catch {
    projectPlaywright = undefined;
  }
  if (!projectVersion) {
    add({
      id: 'playwright_test',
      ok: false,
      detail: '@playwright/test is not installed in this project',
      fix: `Install it (ask the user first): \`${cmd.addDev('@playwright/test')}\`.`,
    });
  } else if (!versionAtLeast(projectVersion, MIN_PLAYWRIGHT)) {
    add({
      id: 'playwright_test',
      ok: false,
      detail: `@playwright/test ${projectVersion} is older than ${MIN_PLAYWRIGHT}`,
      fix: `Upgrade it (ask the user first): \`${cmd.addDev('@playwright/test@latest')}\`.`,
    });
  } else {
    add({ id: 'playwright_test', ok: true, detail: `@playwright/test ${projectVersion}` });
  }

  // 5. Browsers: Refraction's own copy records, the project's copy runs. Different versions need
  //    different browser downloads.
  const ownVersion = refractionPlaywrightVersion();
  const ownBrowser = (() => {
    try {
      return existsSync(chromium.executablePath());
    } catch {
      return false;
    }
  })();
  add({
    id: 'browser_recording',
    ok: ownBrowser,
    detail: ownBrowser
      ? `Chromium for Playwright ${ownVersion} (used to record)`
      : `Chromium for Playwright ${ownVersion} (used to record) is not downloaded`,
    ...(ownBrowser
      ? {}
      : {
          fix: `Download it (ask the user first): \`npx playwright@${ownVersion} install chromium\`.`,
        }),
  });
  if (projectPlaywright && projectVersion && projectVersion !== ownVersion) {
    let found: boolean | undefined;
    try {
      const corePath = createRequire(projectPlaywright).resolve('playwright-core');
      const core = createRequire(projectPlaywright)(corePath) as {
        chromium: { executablePath(): string };
      };
      found = existsSync(core.chromium.executablePath());
    } catch {
      found = undefined;
    }
    if (found !== undefined) {
      add({
        id: 'browser_runs',
        ok: found,
        detail: found
          ? `Chromium for the project's Playwright ${projectVersion} (used to run)`
          : `Chromium for the project's Playwright ${projectVersion} (used to run) is not downloaded`,
        ...(found
          ? {}
          : {
              fix: `Download it (ask the user first): \`${cmd.exec('playwright install chromium')}\`.`,
            }),
      });
    }
  }

  // 6. Personas: credentials set (names only), and their login flow.
  const names = Object.keys(config.personas);
  if (args.persona && !names.includes(args.persona)) {
    throw new Error(`Unknown persona "${args.persona}". Configured: ${names.join(', ')}`);
  }
  const set = setNames(dir);
  const personas = [];
  for (const persona of args.persona ? [args.persona] : names) {
    const user = secretEnvName(persona, 'username');
    const pass = secretEnvName(persona, 'password');
    const missing = [user, pass].filter((n) => !set.has(n));
    add({
      id: `credentials:${persona}`,
      ok: missing.length === 0,
      detail: missing.length ? `${missing.join(' and ')} not set` : `${user} and ${pass} are set`,
      ...(missing.length
        ? {
            fix: `The user fills in ${missing.join(' and ')} in .env.refraction themselves. Do not ask for the values and never type them.`,
          }
        : {}),
    });
    const flow: FlowFile | undefined = await readFlow(dir, loginFlowId(persona)).catch(
      () => undefined,
    );
    const status: FlowStatus | 'missing' = flow ? effectiveStatus(flow).status : 'missing';
    const loginFix: Record<string, string> = {
      missing: `Call refraction_init (it creates a draft login flow "${loginFlowId(persona)}"), or save one with refraction_flow_save.`,
      draft: `Show the login flow "${loginFlowId(persona)}" to the user and call refraction_flow_approve once they confirm.`,
      approved: `Record the login flow with refraction_record_start({ flow_id: "${loginFlowId(persona)}" }).`,
      stale: `Record the login flow again with refraction_record_start({ flow_id: "${loginFlowId(persona)}" }).`,
    };
    add({
      id: `login_flow:${persona}`,
      ok: status === 'active',
      detail: `login flow ${loginFlowId(persona)}: ${status}`,
      ...(status === 'active' ? {} : { fix: loginFix[status] }),
    });
    const entry: Record<string, unknown> = {
      name: persona,
      username_set: set.has(user),
      password_set: set.has(pass),
      login_flow: status,
      login_state_saved: existsSync(join(dir, '.refraction/.auth', `${persona}.json`)),
    };
    // 7. Optionally, really sign in (a login event on the dev app, so only when asked).
    if (args.try_login && flow && status === 'active' && missing.length === 0 && up) {
      const run = await executeRun(dir, { flows: [flow], trigger: 'check' });
      const mine = run.record.flows.find((f) => f.flow_id === flow.id);
      entry.login_check = { class: mine?.class ?? 'unknown', run_id: run.record.run_id };
      add({
        id: `login:${persona}`,
        ok: mine?.class === 'passed',
        detail:
          mine?.class === 'passed'
            ? 'the login works'
            : `the login did not pass: ${mine?.reason ?? 'no result'}`,
        ...(mine?.class === 'passed'
          ? {}
          : {
              fix: `See refraction_run_get with run_id ${run.record.run_id}; check the credentials with the user (without asking for them).`,
            }),
      });
    }
    personas.push(entry);
  }

  // 8. Information.
  const flows = (await listFlows(dir)).flatMap((e) => (e.flow ? [e.flow] : []));
  const byStatus: Record<string, number> = {};
  for (const f of flows.filter((x) => x.kind === 'flow')) {
    const s = effectiveStatus(f).status;
    byStatus[s] = (byStatus[s] ?? 0) + 1;
  }
  const info = {
    reset_command: config.reset_command
      ? 'set'
      : 'not set (flows that change data will not repeat cleanly)',
    flows: byStatus,
    latest_run: (await latestRunId(dir)) ?? null,
  };
  return result(checks, personas, warnings, info);
}

function result(
  checks: Check[],
  personas: unknown[],
  warnings: string[],
  info: Record<string, unknown>,
) {
  const blockers = checks
    .filter((c) => !c.ok)
    .map((c) => ({ id: c.id, problem: c.detail, fix: c.fix }));
  return {
    ready: blockers.length === 0,
    blockers,
    checks: checks.map((c) => ({ id: c.id, ok: c.ok, detail: c.detail })),
    ...(personas.length ? { personas } : {}),
    ...(warnings.length ? { warnings } : {}),
    ...(Object.keys(info).length ? { info } : {}),
    next_step: blockers[0]
      ? `Fix the first blocker: ${blockers[0].fix ?? blockers[0].problem} Then call refraction_check_env again.`
      : 'Everything is ready. Propose flows with refraction_flow_save, show them to the user, and record the approved ones.',
  };
}
