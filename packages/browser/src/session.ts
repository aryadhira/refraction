/// <reference lib="dom" />
// DOM types are needed for the function evaluated inside the page (waitForDomQuiet).
import {
  type ActionKind,
  assessLocator,
  type ExpectKind,
  type LocatorQuality,
  parseSecretPlaceholder,
  type RecordedAction,
  type RecordedExpect,
  type RecordingEntry,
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

export interface SessionOptions {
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
  entry: RecordingEntry;
  url: string;
  snapshot: string;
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
 * Guardrails are not part of M0 (they arrive in M1).
 */
export class Session {
  readonly entries: RecordingEntry[] = [];

  private constructor(
    private readonly browser: Browser,
    private readonly context: BrowserContext,
    readonly page: Page,
    private readonly opts: SessionOptions,
  ) {}

  static async launch(opts: SessionOptions): Promise<Session> {
    selectors.setTestIdAttribute(opts.testIdAttribute ?? 'data-testid');
    const browser = await chromium.launch({ headless: !opts.headed });
    const context = await browser.newContext({
      baseURL: opts.baseURL,
      storageState: opts.storageState,
    });
    context.setDefaultTimeout(opts.timeout ?? 5000);
    const page = await context.newPage();
    return new Session(browser, context, page, opts);
  }

  /** Accessibility snapshot with refs. Refs are valid only until the next snapshot. */
  async snapshot(ref?: string): Promise<string> {
    if (ref) return this.page.getByRef(ref).ariaSnapshot({ mode: 'ai' });
    return this.page.ariaSnapshot({ mode: 'ai' });
  }

  async act(input: ActInput): Promise<StepResult> {
    let entry: RecordedAction;

    if (input.action === 'navigate') {
      if (!input.url) throw new Error('navigate needs a url, e.g. "/login"');
      const path = this.toPath(input.url);
      await this.page.goto(path);
      entry = { type: 'action', step_id: input.step_id, action: 'navigate', url: path };
    } else {
      const { locator, code, quality } = await this.resolve(input.ref, input.action);
      let secret: SecretField | undefined;
      let value = input.value;
      if (value !== undefined) {
        secret = parseSecretPlaceholder(value) ?? undefined;
        if (secret) {
          if (input.action !== 'fill') throw new Error('secret placeholders only work with fill');
          value = resolveSecret(this.opts.persona, secret, this.opts.env);
        }
      }
      switch (input.action) {
        case 'click':
          await locator.click();
          break;
        case 'fill':
          await locator.fill(value ?? '');
          break;
        case 'select':
          if (value === undefined) throw new Error('select needs a value (option label or value)');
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
    return { entry, url: this.page.url(), snapshot: await this.snapshot() };
  }

  /** Check an expectation now (polling like a web-first assertion) and record it if it holds. */
  async expect(input: ExpectInput): Promise<StepResult> {
    const timeout = this.opts.timeout ?? 5000;
    let entry: RecordedExpect;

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
    return { entry, url: this.page.url(), snapshot: await this.snapshot() };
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

  private toPath(url: string): string {
    const base = new URL(this.opts.baseURL);
    const u = new URL(url, base);
    if (u.origin !== base.origin) throw new Error(`${url} is not on ${base.origin}`);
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
