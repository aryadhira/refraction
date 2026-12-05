/// <reference lib="dom" />
// DOM types are needed for the function evaluated inside the page (waitForDomQuiet).
import {
  type ActionKind,
  assertBaseUrlAllowed,
  assessAction,
  assessLocator,
  type Decision,
  decideRequest,
  type ExpectKind,
  GuardrailBlockedError,
  type GuardrailDecision,
  type Guardrails,
  isAllowedHost,
  isRiskyPath,
  type LocatorQuality,
  parseSecretPlaceholder,
  type RecordedAction,
  type RecordedExpect,
  type RecordingEntry,
  type RiskyAction,
  resolveSecret,
  type SecretField,
} from '@refraction/core';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type ElementHandle,
  type Locator,
  type Page,
  selectors,
} from 'playwright';
import { DecisionLog, describeElement } from './guard';

export interface SessionOptions {
  /** Layers 1 to 4 (ADR-0009). Required: there is no unguarded session. */
  guardrails: Guardrails;
  /** Extra Chromium arguments. For tests (for example mapping fake hosts to localhost). */
  launchArgs?: string[];
  /**
   * Steps in which the user approved the risky action (ADR-0021). Filled from a flow approval whose
   * content hash is valid, never from tool input. Each approved step allows risky actions on one
   * element, plus the requests and the first dialog that action causes.
   */
  approvedRiskySteps?: readonly string[];
  baseURL: string;
  /** Persona whose secrets `{{persona.*}}` placeholders resolve to. */
  persona: string;
  headed?: boolean;
  testIdAttribute?: string;
  /** Path to a saved storage state (logged-in persona). */
  storageState?: string;
  /** Where secrets are read from. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** Timeout for expectations and actions, in ms. */
  timeout?: number;
}

export interface ActInput {
  step_id: string;
  action: ActionKind;
  /** Element ref from the latest snapshot (all actions except navigate). */
  ref?: string;
  /** For navigate: a path such as "/login" (or a same-origin URL). */
  url?: string;
  /** For fill/select/press. Use `{{persona.username}}` / `{{persona.password}}` for secrets. */
  value?: string;
}

export interface ExpectInput {
  step_id: string;
  kind: ExpectKind;
  ref?: string;
  expected?: string | number;
}

export interface StepResult {
  entry: RecordedAction | RecordedExpect;
  url: string;
  snapshot: string;
  /** Guardrail decisions made while this call ran (blocked requests, dismissed dialogs, …). */
  decisions: GuardrailDecision[];
}

export class ExpectationFailedError extends Error {
  constructor(
    message: string,
    readonly actual: unknown,
  ) {
    super(message);
    this.name = 'ExpectationFailedError';
  }
}

interface Resolved {
  locator: Locator;
  code: string;
  quality: LocatorQuality;
}

/**
 * A browser session the agent drives step by step. Every action and expectation is recorded with
 * the normalized Playwright locator of the element the agent picked by ref (ADR-0017).
 *
 * Guardrails are enforced here, in code (ADR-0009): the context aborts requests that break layers
 * 1 to 3, risky clicks are refused before they happen, dialogs are dismissed, downloads and service
 * workers are off. Record mode only; runs and explore come in later slices.
 */
export class Session {
  readonly entries: RecordingEntry[] = [];
  readonly log = new DecisionLog();
  /** Risky actions performed under an approval, for the user to review. */
  readonly riskyActions: RiskyAction[] = [];
  private stepId: string | undefined;
  private readonly approvedSteps: ReadonlySet<string>;
  private readonly secrets: string[];
  /** The element each approved step was used on: a step is one user action. */
  private readonly riskyTargets = new Map<string, string>();
  /** Set while an approved risky action runs: the first dialog it opens is accepted. */
  private acceptDialogFor: string | undefined;

  private constructor(
    private readonly browser: Browser,
    private readonly context: BrowserContext,
    readonly page: Page,
    private readonly opts: SessionOptions,
  ) {
    this.approvedSteps = new Set(opts.approvedRiskySteps ?? []);
    // The values to keep out of everything the session returns: the persona's own credentials.
    this.secrets = (['username', 'password'] as const).flatMap((field) => {
      try {
        const value = resolveSecret(opts.persona, field, opts.env);
        return value ? [value] : [];
      } catch {
        return [];
      }
    });
  }

  static async launch(opts: SessionOptions): Promise<Session> {
    // Layer 1, again: the session must never start on a host that isn't allowed.
    assertBaseUrlAllowed(opts.baseURL, opts.guardrails);
    selectors.setTestIdAttribute(opts.testIdAttribute ?? 'data-testid');
    const browser = await chromium.launch({ headless: !opts.headed, args: opts.launchArgs });
    try {
      const context = await browser.newContext({
        baseURL: opts.baseURL,
        storageState: opts.storageState,
        // Layer 4: a service worker could answer or send requests behind context.route.
        serviceWorkers: 'block',
        acceptDownloads: false,
      });
      context.setDefaultTimeout(opts.timeout ?? 5000);
      const session = new Session(browser, context, await context.newPage(), opts);
      await session.installGuards();
      return session;
    } catch (e) {
      await browser.close();
      throw e;
    }
  }

  /** Network, dialog, download and WebSocket guards. They cover every page, popups included. */
  private async installGuards(): Promise<void> {
    const g = this.opts.guardrails;

    await this.context.route('**/*', async (route) => {
      const req = route.request();
      const decision = decideRequest(
        { url: req.url(), method: req.method(), isNavigation: req.isNavigationRequest() },
        g,
        { allowRiskyHttp: this.stepId !== undefined && this.approvedSteps.has(this.stepId) },
      );
      if (decision.outcome === 'allowed') {
        this.log.allowedRequests++;
        await route.continue();
        return;
      }
      this.log.add(decision, this.stepId);
      await route.abort('blockedbyclient');
    });

    // WebSockets to hosts that aren't allowed are closed. Allowed hosts (such as a dev server's
    // hot reload) are not intercepted at all.
    await this.context.routeWebSocket(
      (url) => !isAllowedHost(url.hostname, g),
      (ws) => {
        this.log.add(
          {
            layer: 2,
            kind: 'websocket',
            outcome: 'blocked',
            target: ws.url(),
            reason: 'WebSocket to a host that is not allowed',
          },
          this.stepId,
        );
        ws.close();
      },
    );

    // Dialogs are dismissed, so a "Delete?" confirm can't be answered yes (layer 4). The one
    // exception is the first dialog an approved risky action opens (ADR-0023): it is accepted and
    // recorded, so the replay does the same.
    this.context.on('dialog', (dialog) => {
      const step = this.acceptDialogFor;
      if (step) {
        this.acceptDialogFor = undefined;
        this.entries.push({
          type: 'dialog',
          step_id: step,
          action: 'accept',
          message: dialog.message().slice(0, 300),
        });
        this.log.add(
          {
            layer: 4,
            kind: 'dialog',
            outcome: 'allowed',
            target: `${dialog.type()}: ${dialog.message().slice(0, 200)}`,
            reason: `accepted: it belongs to a risky action the user approved in step ${step}`,
          },
          step,
        );
        void dialog.accept().catch(() => {});
        return;
      }
      this.log.add(
        {
          layer: 4,
          kind: 'dialog',
          outcome: 'dismissed',
          target: `${dialog.type()}: ${dialog.message().slice(0, 200)}`,
          reason: 'dialogs are dismissed, never accepted',
        },
        this.stepId,
      );
      void dialog.dismiss().catch(() => {});
    });

    const watch = (page: Page) =>
      page.on('download', (download) => {
        this.log.add(
          {
            layer: 4,
            kind: 'download',
            outcome: 'blocked',
            target: download.suggestedFilename(),
            reason: 'file downloads are not accepted',
          },
          this.stepId,
        );
        void download.cancel().catch(() => {});
      });
    watch(this.page);
    this.context.on('page', watch);
  }

  /**
   * Accessibility snapshot with refs. Refs are valid only until the next snapshot. Playwright's AI
   * snapshot shows the value of text fields, password fields included, so the persona's credentials
   * are redacted before the snapshot leaves the session (ADR-0007): it goes to the agent's model.
   */
  async snapshot(ref?: string): Promise<string> {
    const raw = ref
      ? await this.page.getByRef(ref).ariaSnapshot({ mode: 'ai' })
      : await this.page.ariaSnapshot({ mode: 'ai' });
    return this.redact(raw);
  }

  /** Remove the persona's credential values from text that leaves the session. */
  redact(text: string): string {
    return redactSecrets(text, this.secrets);
  }

  /** Run a step and keep credential values out of any error message it throws. */
  private async guardSecrets<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (e instanceof Error) e.message = this.redact(e.message);
      throw e;
    }
  }

  act(input: ActInput): Promise<StepResult> {
    return this.guardSecrets(() => this.performAct(input));
  }

  expect(input: ExpectInput): Promise<StepResult> {
    return this.guardSecrets(() => this.performExpect(input));
  }

  private async performAct(input: ActInput): Promise<StepResult> {
    let entry: RecordedAction;
    this.stepId = input.step_id;
    const mark = this.log.mark;

    if (input.action === 'navigate') {
      if (!input.url) throw new Error('navigate needs a url, e.g. "/login"');
      const path = this.toPath(input.url);
      const pathname = path.split('?')[0] ?? path;
      if (isRiskyPath(pathname) && !this.approvedSteps.has(input.step_id)) {
        this.refuse({
          layer: 3,
          kind: 'navigation',
          outcome: 'needs_approval',
          target: path,
          reason: `the path "${pathname}" looks destructive`,
        });
      }
      await this.page.goto(path);
      entry = { type: 'action', step_id: input.step_id, action: 'navigate', url: path };
    } else {
      const { locator, code, quality } = await this.resolve(input.ref, input.action);
      // Layer 3: judge the element before anything happens to it.
      if (input.action === 'click' || input.action === 'press') {
        let decision = assessAction(
          await describeElement(locator, code),
          {
            action: input.action,
            key: input.value,
            mode: 'record',
            stepApproved: this.approvedSteps.has(input.step_id),
          },
          this.opts.guardrails,
        );
        if (decision.approvedRisk) decision = this.bindToOneElement(input.step_id, code, decision);
        this.log.add(decision, input.step_id);
        if (decision.outcome !== 'allowed') throw new GuardrailBlockedError(decision);
        if (decision.approvedRisk) {
          this.riskyActions.push({ step_id: input.step_id, target: decision.target });
          this.acceptDialogFor = input.step_id;
        }
      }
      let secret: SecretField | undefined;
      let value = input.value;
      if (value !== undefined) {
        secret = parseSecretPlaceholder(value) ?? undefined;
        if (secret) {
          if (input.action !== 'fill') throw new Error('secret placeholders only work with fill');
          value = resolveSecret(this.opts.persona, secret, this.opts.env);
        }
      }
      try {
        switch (input.action) {
          case 'click':
            await locator.click();
            break;
          case 'fill':
            await locator.fill(value ?? '');
            break;
          case 'select':
            if (value === undefined) {
              throw new Error('select needs a value (option label or value)');
            }
            await locator.selectOption(value);
            break;
          case 'check':
            await locator.check();
            break;
          case 'uncheck':
            await locator.uncheck();
            break;
          case 'press':
            if (!value) throw new Error('press needs a key, e.g. "Enter"');
            await locator.press(value);
            break;
        }
      } finally {
        // An approval covers this action's own dialog, nothing that comes later.
        this.acceptDialogFor = undefined;
      }
      entry = {
        type: 'action',
        step_id: input.step_id,
        action: input.action,
        locator: code,
        // Never store a resolved secret: keep only which field it was.
        ...(secret ? { secret } : input.value !== undefined ? { value: input.value } : {}),
        quality,
      };
    }

    this.entries.push(entry);
    await this.settle();
    return {
      entry,
      url: this.page.url(),
      snapshot: await this.snapshot(),
      decisions: this.log.since(mark),
    };
  }

  /** Check an expectation now (polling like a web-first assertion) and record it if it holds. */
  private async performExpect(input: ExpectInput): Promise<StepResult> {
    const timeout = this.opts.timeout ?? 5000;
    let entry: RecordedExpect;
    this.stepId = input.step_id;
    const mark = this.log.mark;

    if (input.kind === 'url') {
      if (typeof input.expected !== 'string') throw new Error('url expectations need a path');
      const want = this.toPath(input.expected);
      await this.poll(
        () => this.currentPath(),
        (p) => p === want,
        timeout,
        `URL is not ${want}`,
      );
      entry = { type: 'expect', step_id: input.step_id, kind: 'url', expected: want };
    } else {
      const { locator, code, quality } = await this.resolve(input.ref, input.kind);
      switch (input.kind) {
        case 'visible':
          await this.poll(() => locator.isVisible(), Boolean, timeout, 'element is not visible');
          break;
        case 'hidden':
          await this.poll(() => locator.isHidden(), Boolean, timeout, 'element is still visible');
          break;
        case 'text': {
          const want = String(input.expected ?? '');
          await this.poll(
            async () => (await locator.textContent()) ?? '',
            (t) => normalizeWs(t).includes(normalizeWs(want)),
            timeout,
            `element text does not contain "${want}"`,
          );
          break;
        }
        case 'value': {
          const want = String(input.expected ?? '');
          await this.poll(
            () => locator.inputValue(),
            (v) => v === want,
            timeout,
            `value is not "${want}"`,
          );
          break;
        }
        case 'count': {
          const want = Number(input.expected);
          await this.poll(
            () => locator.count(),
            (n) => n === want,
            timeout,
            `count is not ${want}`,
          );
          break;
        }
      }
      entry = {
        type: 'expect',
        step_id: input.step_id,
        kind: input.kind,
        locator: code,
        ...(input.expected !== undefined ? { expected: input.expected } : {}),
        quality,
      };
    }

    this.entries.push(entry);
    return {
      entry,
      url: this.page.url(),
      snapshot: await this.snapshot(),
      decisions: this.log.since(mark),
    };
  }

  async saveStorageState(path: string): Promise<void> {
    await this.context.storageState({ path });
  }

  async close(): Promise<void> {
    await this.browser.close();
  }

  private async resolve(ref: string | undefined, what: string): Promise<Resolved> {
    if (!ref) throw new Error(`${what} needs a ref from the latest snapshot, e.g. "e7"`);
    const raw = this.page.getByRef(ref);
    // Resolve everything that needs the ref first: any later aria snapshot invalidates refs.
    const target = await raw.elementHandle();
    let locator = await raw.normalize();
    // normalize() can fall back to label/text locators built from concatenated text (e.g. a
    // <label> wrapping a <select> includes the option text). Prefer the element's role and
    // accessible name when that uniquely identifies the same element.
    if (TEXT_BASED.test(locator.toString())) {
      locator = (await this.roleLocatorFor(locator, target)) ?? locator;
    }
    await target.dispose();
    const code = locator.toString();
    const count = await locator.count();
    if (count !== 1) {
      throw new Error(
        `locator ${code} for ref ${ref} matches ${count} elements; take a new snapshot`,
      );
    }
    return { locator, code, quality: assessLocator(code) };
  }

  private async roleLocatorFor(
    normalized: Locator,
    target: ElementHandle,
  ): Promise<Locator | undefined> {
    const first = (await normalized.ariaSnapshot()).split('\n')[0] ?? '';
    const m = /^- ([\w-]+)(?: "((?:[^"\\]|\\.)*)")?/.exec(first);
    const role = m?.[1];
    if (!role || NON_ROLES.has(role)) return undefined;
    const name = m?.[2]?.replace(/\\(.)/g, '$1');
    const candidate = name
      ? this.page.getByRole(role as AriaRole, { name, exact: true })
      : this.page.getByRole(role as AriaRole);
    if ((await candidate.count()) !== 1) return undefined;
    const same = await candidate.evaluate((el, t) => el === t, target);
    return same ? candidate : undefined;
  }

  /**
   * Let the page settle after an action so the next snapshot shows the result. SPAs change
   * routes without a page load, so besides load states we wait until the DOM stops changing.
   * This only affects what the agent sees; generated specs rely on Playwright's auto-waiting.
   */
  private async settle(): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.page.waitForLoadState('domcontentloaded');
        await this.page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
        await this.page.evaluate(waitForDomQuiet, { quietMs: 200, maxMs: 3000 });
        return;
      } catch {
        // The page navigated during evaluation; wait for the new document and try once more.
      }
    }
  }

  private currentPath(): string {
    const u = new URL(this.page.url());
    return u.pathname + u.search;
  }

  /**
   * A step is one user action, so an approval allows risky actions on one element: the first one
   * used in the step. A different risky element in the same step needs its own approval.
   */
  private bindToOneElement(stepId: string, locator: string, decision: Decision): Decision {
    const first = this.riskyTargets.get(stepId);
    if (first === undefined) {
      this.riskyTargets.set(stepId, locator);
      return decision;
    }
    if (first === locator) return decision;
    return {
      layer: 3,
      kind: 'action',
      outcome: 'needs_approval',
      target: decision.target,
      reason: `step ${stepId} was approved for another element (${first}), not for this one. Split it into its own step and ask the user to approve that step`,
    };
  }

  /** Log a decision and stop: nothing has been performed yet. */
  private refuse(decision: Decision): never {
    this.log.add(decision, this.stepId);
    throw new GuardrailBlockedError(decision);
  }

  private toPath(url: string): string {
    const base = new URL(this.opts.baseURL);
    const u = new URL(url, base);
    if (u.origin !== base.origin) {
      if (!isAllowedHost(u.hostname, this.opts.guardrails)) {
        this.refuse({
          layer: 1,
          kind: 'navigation',
          outcome: 'blocked',
          target: url,
          reason: `"${u.hostname}" is not an allowed host`,
        });
      }
      throw new Error(`${url} is not on ${base.origin}`);
    }
    return u.pathname + u.search;
  }

  private async poll<T>(
    read: () => Promise<T> | T,
    ok: (v: T) => boolean,
    timeout: number,
    message: string,
  ): Promise<void> {
    const deadline = Date.now() + timeout;
    let last: T | undefined;
    while (Date.now() < deadline) {
      last = await read();
      if (ok(last)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new ExpectationFailedError(`Expectation failed: ${message}`, last);
  }
}

const normalizeWs = (s: string) => s.replace(/\s+/g, ' ').trim();

type AriaRole = Parameters<Page['getByRole']>[0];
const TEXT_BASED = /^(getByLabel|getByText|getByPlaceholder|getByAltText|getByTitle|locator)\(/;
const NON_ROLES = new Set(['generic', 'text', 'none', 'presentation', 'paragraph']);

/** Runs in the page: resolves once the DOM has had no mutations for `quietMs` (max `maxMs`). */
function waitForDomQuiet({ quietMs, maxMs }: { quietMs: number; maxMs: number }): Promise<void> {
  return new Promise((resolve) => {
    let quiet: ReturnType<typeof setTimeout>;
    const done = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(hard);
      resolve();
    };
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, quietMs);
    });
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    quiet = setTimeout(done, quietMs);
    const hard = setTimeout(done, maxMs);
  });
}

export const REDACTED = '[redacted secret]';

/**
 * Replace each secret value in `text`. Values of four characters or more are replaced wherever they
 * appear; shorter ones only where a snapshot shows a field's value (at the end of a line after ": "),
 * so a one-letter password doesn't shred unrelated text.
 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const value of [...secrets].sort((a, b) => b.length - a.length)) {
    if (!value) continue;
    if (value.length >= 4) {
      out = out.split(value).join(REDACTED);
    } else {
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`(: )${escaped}$`, 'gm'), `$1${REDACTED}`);
    }
  }
  return out;
}
