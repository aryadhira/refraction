import { existsSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  applyRuleBlock,
  assertBaseUrlAllowed,
  CONFIG_PATH,
  ConfigSchema,
  commandsFor,
  type DetectedProject,
  defaultGuardrails,
  detectProject,
  FlowSaveInputSchema,
  loadConfig,
  loginFlowId,
  type PackageJson,
  PersonaNameSchema,
  RULE_TARGET_PATHS,
  type RuleTarget,
  readFlow,
  saveFlow,
  secretEnvName,
  writeFlow,
} from '@refraction/core';
import { preflight } from '@refraction/runner';
import { parse } from 'yaml';

/**
 * `refraction_init` (ADR-0028): set a project up by detecting and writing, never by installing,
 * downloading or starting anything. Every write is inside the project folder, creates a file or
 * appends to one, and never overwrites. Credentials are never asked for: the user fills them in.
 */

export interface InitArgs {
  base_url?: string;
  personas?: { name: string; description?: string }[];
  add_agent_rule?: boolean;
  agent_rule_target?: RuleTarget;
}

export interface InitDeps {
  /** Whether something answers at a URL. Injected in tests; the real one is a short pre-flight. */
  probe?: (url: string) => Promise<boolean>;
}

type FileAction = 'created' | 'appended' | 'updated' | 'unchanged' | 'exists';
interface FileReport {
  path: string;
  action: FileAction;
  note?: string;
}

export const GITIGNORE_LINES = [
  '.env.refraction',
  '.refraction/.auth/',
  '.refraction/runs/',
  '.refraction/explore/',
  'tests/refraction/.results/',
];

const defaultProbe = async (url: string) => (await preflight(url, 1500)).ok;

async function readPackageJson(dir: string): Promise<PackageJson | undefined> {
  try {
    return JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as PackageJson;
  } catch {
    return undefined;
  }
}

function configText(
  project: string,
  baseUrl: string,
  personas: { name: string; description?: string }[],
): string {
  const q = (s: string) => JSON.stringify(s); // a JSON string is a valid YAML scalar
  return [
    '# Refraction: tests your app through its UI, the way a QA engineer would.',
    '# This file is yours: Refraction never overwrites it. Unknown keys are an error, on purpose.',
    'version: 1',
    `project: ${q(project)}`,
    '# Where your dev server runs. Only local hosts are allowed unless you add one to',
    '# guardrails.allowed_hosts (dev or test environments only).',
    `base_url: ${q(baseUrl)}`,
    '# Test users. Their logins go in .env.refraction as REFRACTION_<NAME>_USERNAME and',
    '# REFRACTION_<NAME>_PASSWORD, which you fill in yourself. No 2FA or CAPTCHA.',
    'personas:',
    ...personas.flatMap((p) => [
      `  ${p.name}:`,
      `    description: ${q(p.description ?? 'A test user')}`,
    ]),
    '# A command that puts the app data back to a known state; Refraction runs it before every',
    '# run and recording. For example:',
    '# reset_command: npm run db:seed:test',
    'browser:',
    '  headed_record: true',
    '  test_id_attribute: data-testid',
    'guardrails:',
    '  allowed_hosts: []',
    '  extra_risky_keywords: []',
    '  network_allow: []',
    'run:',
    '  retries: 1',
    '  keep_runs: 20',
    '',
  ].join('\n');
}

const ENV_HEADER = [
  '# Refraction test users. Fill these in yourself; never paste them into a chat.',
  '# Use test accounts with no 2FA or CAPTCHA, never your own login. This file is gitignored.',
];

/** Variable names defined in an env file. Values are never kept. */
export function envNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m?.[1]) names.add(m[1]);
  }
  return names;
}

async function ensureGitignore(dir: string): Promise<FileReport> {
  const file = join(dir, '.gitignore');
  const existing = existsSync(file) ? await readFile(file, 'utf8') : undefined;
  const present = new Set((existing ?? '').split(/\r?\n/).map((l) => l.trim().replace(/^\//, '')));
  const missing = GITIGNORE_LINES.filter((l) => !present.has(l));
  if (missing.length === 0) return { path: '.gitignore', action: 'unchanged' };
  const eol = existing?.includes('\r\n') ? '\r\n' : '\n';
  const lead =
    existing === undefined || existing === '' ? '' : existing.endsWith('\n') ? eol : `${eol}${eol}`;
  const block = ['# Refraction: local data and secrets', ...missing].join(eol);
  if (existing === undefined) {
    await writeFile(file, `${block}${eol}`);
    return { path: '.gitignore', action: 'created' };
  }
  await appendFile(file, `${lead}${block}${eol}`);
  return { path: '.gitignore', action: 'appended', note: `added ${missing.join(', ')}` };
}

async function ensureEnvFile(dir: string, personas: string[]): Promise<FileReport> {
  const file = join(dir, '.env.refraction');
  const wanted = personas.flatMap((p) => [
    secretEnvName(p, 'username'),
    secretEnvName(p, 'password'),
  ]);
  if (!existsSync(file)) {
    await writeFile(file, `${[...ENV_HEADER, ...wanted.map((n) => `${n}=`)].join('\n')}\n`, {
      mode: 0o600,
    });
    return {
      path: '.env.refraction',
      action: 'created',
      note: 'empty values: the user fills them in',
    };
  }
  const text = await readFile(file, 'utf8');
  const missing = wanted.filter((n) => !envNames(text).has(n));
  if (missing.length === 0) return { path: '.env.refraction', action: 'exists' };
  const lead = text === '' || text.endsWith('\n') ? '' : '\n';
  await appendFile(file, `${lead}${missing.map((n) => `${n}=`).join('\n')}\n`);
  return {
    path: '.env.refraction',
    action: 'appended',
    note: `added the empty names ${missing.join(', ')}`,
  };
}

async function ensureLoginDraft(dir: string, persona: string): Promise<FileReport> {
  const id = loginFlowId(persona);
  const path = `.refraction/flows/${id}.yaml`;
  if (await readFlow(dir, id).catch(() => true)) return { path, action: 'exists' };
  const input = FlowSaveInputSchema.parse({
    id,
    name: `${persona.replace(/_/g, ' ')} logs in`.replace(/^./, (c) => c.toUpperCase()),
    persona,
    kind: 'login',
    steps: [
      { id: 's1', do: 'Open the login page' },
      { id: 's2', do: `Enter the ${persona} test user's email and password` },
      { id: 's3', do: 'Sign in', expect: ['The signed-in area of the app is shown'] },
    ],
    source: { generated_by: 'agent', derived_from: ['refraction_init'] },
  });
  await writeFlow(dir, saveFlow(undefined, input).file);
  return {
    path,
    action: 'created',
    note: 'a draft: show it to the user and approve it before recording',
  };
}

async function ensureAgentRule(dir: string, target: RuleTarget | undefined): Promise<FileReport> {
  let chosen = target;
  if (!chosen) {
    const existing = (Object.keys(RULE_TARGET_PATHS) as RuleTarget[]).filter((t) =>
      existsSync(join(dir, RULE_TARGET_PATHS[t])),
    );
    if (existing.length !== 1) {
      return {
        path: '(agent rule)',
        action: 'unchanged',
        note:
          existing.length === 0
            ? 'No CLAUDE.md, AGENTS.md or .cursor/rules/refraction.mdc exists. Ask the user which one to use and call again with agent_rule_target.'
            : `Several rule files exist (${existing.map((t) => RULE_TARGET_PATHS[t]).join(', ')}). Ask the user which one to use and call again with agent_rule_target.`,
      };
    }
    chosen = existing[0];
  }
  const rel = RULE_TARGET_PATHS[chosen as RuleTarget];
  const file = join(dir, rel);
  const existing = existsSync(file) ? await readFile(file, 'utf8') : undefined;
  const r = applyRuleBlock(existing, chosen as RuleTarget);
  if (!r.ok) return { path: rel, action: 'unchanged', note: r.error };
  if (r.action !== 'unchanged') {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, r.content);
  }
  return { path: rel, action: r.action };
}

export async function initTool(dir: string, args: InitArgs, deps: InitDeps = {}) {
  const probe = deps.probe ?? defaultProbe;
  const packageJson = await readPackageJson(dir);
  const detected: DetectedProject = detectProject({
    packageJson,
    files: await readdir(dir),
    folderName: basename(dir),
  });
  const cmd = commandsFor(detected.packageManager);
  const configExists = existsSync(join(dir, CONFIG_PATH));
  const files: FileReport[] = [];
  const notes: string[] = [];

  // Personas: from an existing config (never rewritten), else from the input, else one "user".
  let personas: { name: string; description?: string }[];
  let baseUrl: string;
  let devServerRunning: boolean;
  if (configExists) {
    const config = await loadConfig(dir);
    personas = Object.entries(config.personas).map(([name, p]) => ({
      name,
      description: p.description,
    }));
    baseUrl = config.base_url;
    devServerRunning = await probe(baseUrl);
    if (args.personas?.length || args.base_url) {
      notes.push(
        `${CONFIG_PATH} already exists and is left as is; change base_url or personas there.`,
      );
    }
  } else {
    personas = args.personas?.length
      ? args.personas
      : [{ name: 'user', description: 'A test user' }];
    for (const p of personas) {
      const r = PersonaNameSchema.safeParse(p.name);
      if (!r.success)
        throw new Error(
          `"${p.name}" is not a valid persona name: use lower snake case, e.g. "admin".`,
        );
    }
    if (args.base_url) {
      baseUrl = args.base_url;
      devServerRunning = await probe(baseUrl);
    } else {
      const urls = detected.candidatePorts.map((p) => `http://localhost:${p}`);
      const answered: string[] = [];
      await Promise.all(urls.map(async (u) => ((await probe(u)) ? answered.push(u) : undefined)));
      answered.sort((a, b) => urls.indexOf(a) - urls.indexOf(b));
      if (answered.length > 1) {
        return {
          status: 'needs_input' as const,
          question:
            'More than one dev server answers. Ask the user which one is this app, then call refraction_init again with base_url.',
          candidates: answered,
          detected: summarize(detected),
          files: [],
        };
      }
      baseUrl = answered[0] ?? urls[0] ?? 'http://localhost:3000';
      devServerRunning = answered.length === 1;
    }
    // Layer 1: only the user can allow another host, in the config (ADR-0009).
    assertBaseUrlAllowed(baseUrl, defaultGuardrails());
    const text = configText(detected.name, baseUrl, personas);
    ConfigSchema.parse(parse(text)); // never write a config Refraction itself would reject
    await mkdir(join(dir, '.refraction'), { recursive: true });
    await writeFile(join(dir, CONFIG_PATH), text);
    files.push({ path: CONFIG_PATH, action: 'created' });
  }
  if (configExists) files.push({ path: CONFIG_PATH, action: 'exists' });

  // The ignore rules come first, so .env.refraction is never even briefly committable.
  files.push(await ensureGitignore(dir));
  files.push(
    await ensureEnvFile(
      dir,
      personas.map((p) => p.name),
    ),
  );
  for (const p of personas) files.push(await ensureLoginDraft(dir, p.name));
  if (args.add_agent_rule) files.push(await ensureAgentRule(dir, args.agent_rule_target));

  const envNamesList = personas.flatMap((p) => [
    secretEnvName(p.name, 'username'),
    secretEnvName(p.name, 'password'),
  ]);
  const nextSteps: string[] = [];
  if (!devServerRunning) {
    nextSteps.push(
      `Start the dev server so it answers at ${baseUrl}${detected.devScript ? `: \`${cmd.run(detected.devScript.name)}\`` : ''}. Refraction does not start it.`,
    );
  }
  if (detected.hasPackageJson && !detected.listsPlaywrightTest) {
    nextSteps.push(
      `Install Playwright's test runner (ask the user first): \`${cmd.addDev('@playwright/test')}\`.`,
    );
  }
  nextSteps.push(
    `Make sure the browser is downloaded (ask the user first): \`${cmd.exec('playwright install chromium')}\`.`,
  );
  nextSteps.push(
    `The user fills in ${envNamesList.join(', ')} in .env.refraction themselves. Do not ask them for the values and never type them.`,
  );
  nextSteps.push(
    'Call refraction_check_env: it lists what is still missing, with the exact fix for each.',
  );
  if (!args.add_agent_rule) {
    nextSteps.push(
      'Offer the agent rule (it makes you re-run flows after every feature): refraction_init with add_agent_rule and agent_rule_target ("CLAUDE.md", "AGENTS.md" or "cursor").',
    );
  }

  return {
    status: 'ok' as const,
    detected: summarize(detected),
    base_url: baseUrl,
    dev_server_running: devServerRunning,
    personas: personas.map((p) => p.name),
    files,
    ...(notes.length ? { notes } : {}),
    next_steps: nextSteps,
  };
}

function summarize(d: DetectedProject) {
  return {
    project: d.name,
    framework: d.framework?.label ?? 'unknown',
    package_manager: d.packageManager,
    ...(d.devScript ? { dev_script: `${d.devScript.name}: ${d.devScript.command}` } : {}),
    candidate_urls: d.candidatePorts.map((p) => `http://localhost:${p}`),
  };
}
