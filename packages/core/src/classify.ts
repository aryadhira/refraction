import type { Classification, Evidence, EvidenceDecision } from './run-result';

/**
 * The deterministic classifier (ARCHITECTURE §2.5, ADR-0026). It reads Playwright's own error text,
 * so its rules are tied to that wording; they are tested with real messages, and anything that
 * matches no rule is `unknown` rather than a guess.
 */

export interface AttemptInput {
  status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
  /** The test-level error message, with or without colour codes. */
  error?: string;
  steps: { title: string; error?: string }[];
  /** The evidence file of this attempt, when it was written. */
  evidence?: Evidence;
}

export interface ClassifyInput {
  /** `setup` for login flows, `flows` for the rest. */
  project: string;
  /** Playwright's verdict over all attempts. */
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  attempts: AttemptInput[];
  /** The login (setup) test this one depends on failed, so Playwright skipped it. */
  setupFailed?: boolean;
  /** The pre-flight request to base_url failed. */
  preflightError?: string;
  /** The reset command failed before the run, with its output. Nothing was run. */
  resetError?: string;
  /** The persona, for the message. */
  persona?: string;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes
const ANSI = /\u001b\[[0-9;]*m/g;
export const stripAnsi = (s: string): string => s.replace(ANSI, '');

const CONNECTION =
  /net::ERR_(?:CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_TIMED_OUT|CONNECTION_CLOSED|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED)|\bECONNREFUSED\b|\bENOTFOUND\b|\bECONNRESET\b/;
const MISSING_SECRET = /Missing secret/;
/** The generated fixture's message when the reset before a retry or repetition fails. */
export const RESET_FAILED = /Refraction reset command failed/;
/** Playwright's error when the browser for its version was never downloaded. */
const MISSING_BROWSER = /Executable doesn't exist/;
/** `locator.click:`, `page.goto:`, `frame.fill:` and so on: an action, as opposed to an expectation. */
const ACTION_ERROR = /^(?:\w*Error: )?(?:page|locator|frame|elementHandle)\.(\w+):/;
const EXPECT_ERROR = /^(?:\w*Error: )?expect(?:\.\w+)?\(/;

/** Titles are `<step id>: <text>` (the fixture's `step()`); anything else has no step id. */
export function parseStepTitle(title: string): { id: string; title: string } | undefined {
  const m = /^([A-Za-z0-9][A-Za-z0-9_-]*): (.*)$/.exec(title);
  return m ? { id: m[1] as string, title: m[2] as string } : undefined;
}

/**
 * The step that failed: the first one with an error, preferring our own `<id>: <text>` steps over
 * Playwright's internal ones (hooks, fixtures).
 */
function failingStep(attempt: AttemptInput) {
  const withError = attempt.steps.filter((s) => s.error !== undefined);
  const own = withError.find((s) => parseStepTitle(s.title));
  const picked = own ?? withError[0];
  if (picked) {
    return { step: parseStepTitle(picked.title), error: stripAnsi(picked.error ?? '') };
  }
  return { step: undefined, error: stripAnsi(attempt.error ?? '') };
}

/** `Expected: …` and `Received: …` lines from an expectation message. */
export function expectedReceived(message: string): { expected?: string; received?: string } {
  const expected = /^Expected(?: string| pattern| substring)?:\s*(.*)$/m.exec(message)?.[1]?.trim();
  const received = /^Received(?: string)?:\s*(.*)$/m.exec(message)?.[1]?.trim();
  return { ...(expected ? { expected } : {}), ...(received ? { received } : {}) };
}

const firstLine = (s: string) =>
  s
    .split('\n')
    .find((l) => l.trim())
    ?.trim() ?? '';

function blockedIn(evidence: Evidence | undefined, stepId: string | undefined): EvidenceDecision[] {
  const bad = (evidence?.decisions ?? []).filter(
    (d) => d.outcome === 'blocked' || d.outcome === 'needs_approval',
  );
  // With no step to point at, any block in the test counts.
  return stepId === undefined ? bad : bad.filter((d) => d.step_id === stepId);
}

/** Classify one flow's result. Pure: same input, same class. */
export function classifyTest(input: ClassifyInput): Classification {
  const done = (c: Omit<Classification, 'guardrail'> & { guardrail?: EvidenceDecision[] }) => ({
    guardrail: [],
    ...c,
  });

  if (input.preflightError) {
    return done({
      class: 'env',
      reason: `The dev server is not reachable: ${input.preflightError}. Nothing was run.`,
    });
  }
  if (input.resetError) {
    return done({
      class: 'env',
      reason: `The reset command failed, so nothing was run: ${input.resetError}`,
    });
  }
  if (input.setupFailed) {
    return done({
      class: 'env',
      reason: `The login for ${input.persona ? `persona "${input.persona}"` : 'this flow'} failed, so the flow did not run. Check the test user's credentials in .env.refraction and the login flow.`,
    });
  }
  if (input.status === 'passed') return done({ class: 'passed', reason: 'All steps passed.' });
  if (input.status === 'skipped') {
    return done({ class: 'unknown', reason: 'The test was skipped without a known cause.' });
  }
  if (input.status === 'flaky') {
    const failed = input.attempts.filter((a) => a.status !== 'passed').length;
    return done({
      class: 'flaky',
      reason: `It failed ${failed} time${failed === 1 ? '' : 's'} and then passed on retry. It is unstable, not necessarily broken.`,
    });
  }

  const last = input.attempts.at(-1);
  if (!last) return done({ class: 'unknown', reason: 'There is no result to classify.' });
  const { step, error } = failingStep(last);
  const where = step ? ` in step ${step.id} ("${step.title}")` : '';
  const stepRef = step ? { failing_step: step } : {};

  // A failed reset before a retry or repetition is the environment, whatever step it surfaced in.
  if (RESET_FAILED.test(error)) {
    return done({
      class: 'env',
      reason: `The reset command failed before a retry or repetition: ${firstLine(error)}`,
      ...stepRef,
    });
  }

  // 1. A guardrail stopped something in the failing step.
  const blocked = blockedIn(last.evidence, step?.id);
  if (blocked.length) {
    const what = blocked.map((d) => `${d.target} (${d.reason})`).join('; ');
    return done({
      class: 'guardrail_blocked',
      reason: `A guardrail stopped an action${where}: ${what}. Ask the user to approve it or change the flow.`,
      guardrail: blocked,
      ...stepRef,
    });
  }

  // 2. Not a test result: the environment.
  if (MISSING_BROWSER.test(error)) {
    return done({
      class: 'env',
      reason:
        "The browser for the project's Playwright version is not downloaded. Run `npx playwright install chromium` in the project (refraction_check_env gives the exact command).",
      ...stepRef,
    });
  }
  if (MISSING_SECRET.test(error)) {
    return done({
      class: 'env',
      reason: `${firstLine(error)}. Set the persona's credentials in .env.refraction.`,
      ...stepRef,
    });
  }
  if (CONNECTION.test(error)) {
    return done({
      class: 'env',
      reason: `The app could not be reached${where}: ${firstLine(error)}`,
      ...stepRef,
    });
  }
  const serverErrors = (last.evidence?.server_errors ?? []).filter(
    (e) => step === undefined || e.step_id === step.id,
  );
  if (serverErrors.length) {
    const first = serverErrors[0];
    return done({
      class: 'env',
      reason: `The app answered with a server error${where}: ${first?.status} for ${first?.url}`,
      ...stepRef,
    });
  }

  // A login that does not end where it should is a problem with the test user or the login
  // setup, which the user prepares (ADR-0007), not a test result about the app.
  if (input.project === 'setup' && EXPECT_ERROR.test(firstLine(error))) {
    return done({
      class: 'env',
      reason: `The login did not succeed${where}. Check the test user's credentials in .env.refraction and that the user can sign in.`,
      ...stepRef,
    });
  }

  // 3. An expectation failed: the app no longer behaves as agreed.
  if (EXPECT_ERROR.test(firstLine(error))) {
    const { expected, received } = expectedReceived(error);
    const missing = /element\(s\) not found/.test(error);
    return done({
      class: 'bug',
      reason: missing
        ? `The thing the expectation looks at is not on the page${where}.`
        : `An expectation failed${where}: the page does not show what was agreed.`,
      ...(expected ? { expected } : {}),
      ...(received ? { received } : {}),
      ...stepRef,
    });
  }

  // 4. An action failed.
  if (ACTION_ERROR.test(firstLine(error))) {
    if (/strict mode violation/.test(error)) {
      return done({
        class: 'outdated',
        reason: `The element to act on is ambiguous now${where}: its locator matches more than one element. The flow needs to be recorded again.`,
        ...stepRef,
      });
    }
    const found = /locator resolved to/.test(error);
    if (!found && /waiting for /.test(error)) {
      return done({
        class: 'outdated',
        reason: `The element to act on was not found${where}. The UI probably changed; the flow needs to be recorded again.`,
        ...stepRef,
      });
    }
    if (found) {
      const cause =
        error
          .split('\n')
          .map((l) => l.replace(/^\s*-\s*/, '').trim())
          .find((l) =>
            /intercepts pointer events|not enabled|not visible|not stable|disabled/.test(l),
          ) ?? firstLine(error);
      return done({
        class: 'bug',
        reason: `The element was found but could not be used${where}: ${cause}`,
        ...stepRef,
      });
    }
  }

  return done({
    class: 'unknown',
    reason: `The failure matches no known pattern${where}: ${firstLine(error) || 'no error message'}`,
    ...stepRef,
  });
}
