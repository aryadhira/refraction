// The Playwright fixture Refraction generates into a user's repo (ADR-0024). It is bundled by
// scripts/build.mjs, so it may import only `@playwright/test`, `node:*` and the engine entry of
// `core`. `createTest` receives the project's guardrails and the page guard script from the
// generated file, so a plain `npx playwright test` behaves like a Refraction run.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { test as base, expect } from '@playwright/test';
import {
  type Decision,
  decideRequest,
  type Guardrails,
  isAllowedHost,
} from '@refraction/core/engine';

export interface SupportConfig {
  guardrails: Guardrails;
  /** The in-page guard, as one script that defines `__rf.install`. */
  pageGuard: string;
  /** The project's `reset_command`, run before every retry and repetition after the first. */
  resetCommand?: string | null;
}

interface StepRecord {
  id: string;
  title: string;
  status: 'passed' | 'failed';
  screenshot?: string;
}
type Logged = Decision & { step_id?: string; at: string };

export type StepFn = <T>(id: string, title: string, body: () => Promise<T>) => Promise<T>;

interface Options {
  /** Targets the user approved to be clicked even though they look risky: `button "Delete order 7"`. */
  approvedRisky: string[];
}
interface Fixtures {
  refraction: { step: StepFn; acceptNextDialog: () => void };
  step: StepFn;
  acceptNextDialog: () => void;
}

/** The same limits as the runner's reset (ADR-0027). */
const RESET_TIMEOUT_MS = 2 * 60_000;
const RESET_OUTPUT_CHARS = 500;

/**
 * Put the app's data back before a retry or a repetition: they run in the same Playwright process,
 * so the runner can't do it between them. A failure is the environment's, not the flow's; the
 * message is what the classifier looks for.
 */
function resetBeforeRerun(command: string): void {
  const r = spawnSync(command, {
    shell: true,
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: RESET_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
  });
  if (r.error || r.status !== 0) {
    const how = r.error ? r.error.message : `exit ${r.status}`;
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().slice(-RESET_OUTPUT_CHARS);
    throw new Error(`Refraction reset command failed (${how})${out ? `: ${out}` : ''}`);
  }
}

/** After an approved click, risky HTTP (DELETE and the like) is allowed for this long. */
const RISKY_HTTP_WINDOW_MS = 5000;

/** The flow id is the spec file name without its extension. */
export const flowIdOf = (file: string): string =>
  basename(file).replace(/\.(spec|setup)\.[jt]s$/, '');

export function createTest(config: SupportConfig) {
  const g = config.guardrails;

  const test = base.extend<Fixtures & Options>({
    approvedRisky: [[], { option: true }],

    refraction: [
      async ({ context, page, approvedRisky }, use, testInfo) => {
        // A retry or a repetition after the first starts from the same data as the first attempt.
        if (config.resetCommand && (testInfo.retry > 0 || testInfo.repeatEachIndex > 0)) {
          resetBeforeRerun(config.resetCommand);
        }

        const runDir =
          process.env.REFRACTION_RUN_DIR ?? join(process.cwd(), '.refraction', 'runs', 'adhoc');
        const flow = flowIdOf(testInfo.file);
        const attempt = `attempt${testInfo.retry}`;

        let currentStep: string | undefined;
        let allowRiskyUntil = 0;
        let acceptNext = false;
        const steps: StepRecord[] = [];
        const decisions: Logged[] = [];
        const consoleLines: { type: string; text: string; step_id?: string }[] = [];
        const failedRequests: { url: string; method: string; failure: string; step_id?: string }[] =
          [];
        const serverErrors: { url: string; status: number; step_id?: string }[] = [];
        const log = (d: Decision): void => {
          decisions.push({ ...d, step_id: currentStep, at: new Date().toISOString() });
        };

        // Layers 1 to 3 at the network level, for every page, popups included.
        await context.route('**/*', async (route) => {
          const req = route.request();
          const decision = decideRequest(
            { url: req.url(), method: req.method(), isNavigation: req.isNavigationRequest() },
            g,
            { allowRiskyHttp: Date.now() < allowRiskyUntil },
          );
          if (decision.outcome === 'allowed') {
            await route.continue();
            return;
          }
          log(decision);
          await route.abort('blockedbyclient');
        });
        await context.routeWebSocket(
          (url) => !isAllowedHost(url.hostname, g),
          (ws) => {
            log({
              layer: 2,
              kind: 'websocket',
              outcome: 'blocked',
              target: ws.url(),
              reason: 'WebSocket to a host that is not allowed',
            });
            ws.close();
          },
        );

        // The in-page guard reports what it blocked, and when an approved click happened.
        await context.exposeBinding('__rfReport', (_source, raw: string) => {
          try {
            const msg = JSON.parse(raw) as { kind: 'blocked' | 'approved'; decision: Decision };
            if (msg.kind === 'approved') allowRiskyUntil = Date.now() + RISKY_HTTP_WINDOW_MS;
            log(msg.decision);
          } catch {
            // ignore a malformed report
          }
        });
        await context.addInitScript({
          content: `${config.pageGuard}\n;__rf.install(${JSON.stringify({ guardrails: g, approvedRisky })});`,
        });

        // The only dialog handler: a second one in a spec would throw "already handled".
        context.on('dialog', (dialog) => {
          const target = `${dialog.type()}: ${dialog.message().slice(0, 200)}`;
          if (acceptNext) {
            acceptNext = false;
            log({
              layer: 4,
              kind: 'dialog',
              outcome: 'allowed',
              target,
              reason: 'accepted: the user approved this risky action',
            });
            void dialog.accept().catch(() => {});
          } else {
            log({
              layer: 4,
              kind: 'dialog',
              outcome: 'dismissed',
              target,
              reason: 'dialogs are dismissed, never accepted',
            });
            void dialog.dismiss().catch(() => {});
          }
        });

        context.on('console', (msg) => {
          if (msg.type() === 'error') {
            consoleLines.push({
              type: 'console.error',
              text: msg.text().slice(0, 300),
              step_id: currentStep,
            });
          }
        });
        context.on('weberror', (e) => {
          consoleLines.push({
            type: 'pageerror',
            text: String(e.error()).slice(0, 300),
            step_id: currentStep,
          });
        });
        context.on('requestfailed', (req) => {
          const failure = req.failure()?.errorText ?? 'failed';
          // Our own guard aborts with "blocked by client"; that is a decision, not a failure.
          if (/ERR_BLOCKED_BY_CLIENT/.test(failure)) return;
          failedRequests.push({
            url: req.url(),
            method: req.method(),
            failure,
            step_id: currentStep,
          });
        });
        context.on('response', (res) => {
          if (res.status() >= 500)
            serverErrors.push({ url: res.url(), status: res.status(), step_id: currentStep });
        });

        const step: StepFn = async (id, title, body) => {
          currentStep = id;
          const record: StepRecord = { id, title, status: 'passed' };
          steps.push(record);
          try {
            return await test.step(`${id}: ${title}`, body);
          } catch (error) {
            record.status = 'failed';
            throw error;
          } finally {
            // A screenshot per step, taken even when the step failed; the page may be gone.
            const file = join(runDir, 'evidence', flow, `${id}.${attempt}.jpg`);
            try {
              mkdirSync(join(runDir, 'evidence', flow), { recursive: true });
              await page.screenshot({ path: file, type: 'jpeg', quality: 70, timeout: 5000 });
              record.screenshot = relative(runDir, file);
            } catch {
              // no screenshot for this step
            }
          }
        };

        await use({
          step,
          acceptNextDialog: () => {
            acceptNext = true;
          },
        });

        // Teardown runs even when the test failed.
        try {
          mkdirSync(join(runDir, 'evidence'), { recursive: true });
          writeFileSync(
            join(runDir, 'evidence', `${flow}.${attempt}.json`),
            `${JSON.stringify(
              {
                version: 1,
                flow,
                project: testInfo.project.name,
                retry: testInfo.retry,
                steps,
                decisions,
                console: consoleLines,
                failed_requests: failedRequests,
                server_errors: serverErrors,
              },
              null,
              2,
            )}\n`,
          );
        } catch {
          // evidence is best effort; the test result stands
        }
      },
      { auto: true },
    ],

    step: async ({ refraction }, use) => use(refraction.step),
    acceptNextDialog: async ({ refraction }, use) => use(refraction.acceptNextDialog),
  });

  return { test, expect };
}
