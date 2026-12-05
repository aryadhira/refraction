/// <reference lib="dom" />
// DOM types are needed for `readDom`, which runs inside the page.
import {
  assessAction,
  type ExploredControl,
  type ExploredForm,
  type ExploredLink,
  type ExploredPage,
  type ExploreResult,
  findLayout,
  type Guardrails,
  isRiskyPath,
  type LinkInput,
  linkDecision,
  routeKey,
  type SkipReason,
} from '@refraction/core';
import { describeElement } from './guard';
import { Session } from './session';

/**
 * The crawl behind `refraction_explore` (ADR-0029). It only ever navigates to links it found and reads
 * the page: it never clicks, types or submits. It runs in the guarded session, so the network rules,
 * dismissed dialogs and blocked downloads apply. Credentials are redacted from the whole result.
 */

export interface ExploreOptions {
  guardrails: Guardrails;
  baseURL: string;
  /** Without a persona the crawl is anonymous. */
  persona?: string;
  /** The persona's saved login state. */
  storageState?: string;
  env?: Record<string, string | undefined>;
  startPath?: string;
  limits: { maxPages: number; maxDepth: number; maxSeconds: number };
  testIdAttribute?: string;
  launchArgs?: string[];
}

/** A route is visited at most this many times; more URLs of it are only counted. */
export const SAMPLES_PER_ROUTE = 2;

const CONTROLS =
  'button, input[type=submit], input[type=button], input[type=image], [role=button], [role=menuitem]';
const MAX_CONTROLS = 100;

interface RawPage {
  title: string;
  headings: string[];
  links: LinkInput[];
  forms: (Omit<ExploredForm, 'risky'> & { action?: string })[];
  tables: { columns: string[]; rows: number }[];
}

/** Runs in the page: what a person sees, without anything that needs a click. */
function readDom(): RawPage {
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  // A label's own words: not the text of the field inside it (a select would add all its options).
  const own = (el: Element) => {
    const copy = el.cloneNode(true) as Element;
    for (const n of copy.querySelectorAll('input, select, textarea, option, button')) n.remove();
    return clean(copy.textContent).slice(0, 80);
  };
  const labelOf = (el: HTMLInputElement) => {
    const label = el.labels?.[0];
    if (label) return own(label) || undefined;
    const by = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    return (
      clean(el.getAttribute('aria-label')) ||
      clean(by) ||
      clean(el.getAttribute('placeholder')) ||
      undefined
    );
  };
  const visible = (el: Element) => (el as HTMLElement).checkVisibility?.() ?? true;
  return {
    title: clean(document.title).slice(0, 120),
    headings: [...document.querySelectorAll('h1, h2, h3')]
      .filter(visible)
      .map((h) => clean(h.textContent).slice(0, 100))
      .filter(Boolean)
      .slice(0, 10),
    links: [...document.querySelectorAll('a[href]')]
      .filter(visible)
      .slice(0, 200)
      .map((a) => ({
        href: a.getAttribute('href') ?? '',
        text: clean(a.textContent || a.getAttribute('aria-label')).slice(0, 80),
        download: a.hasAttribute('download'),
      })),
    forms: [...document.querySelectorAll('form')].slice(0, 20).map((f) => {
      const submit = f.querySelector('button:not([type]), button[type=submit], input[type=submit]');
      const action = f.getAttribute('action');
      return {
        ...(action ? { action: new URL(action, document.baseURI).href } : {}),
        method: (f.getAttribute('method') ?? 'get').toLowerCase(),
        fields: [...f.querySelectorAll('input, select, textarea')]
          .filter(
            (e) =>
              !['hidden', 'submit', 'button', 'image', 'reset'].includes(
                (e as HTMLInputElement).type,
              ),
          )
          .slice(0, 50)
          .map((e) => {
            const el = e as HTMLInputElement;
            return {
              ...(labelOf(el) ? { label: labelOf(el) } : {}),
              type: el.type,
              ...(el.getAttribute('name') ? { name: el.getAttribute('name') ?? undefined } : {}),
              ...(el.required ? { required: true } : {}),
            };
          }),
        ...(submit
          ? {
              submit:
                clean(submit.textContent || (submit as HTMLInputElement).value).slice(0, 80) ||
                undefined,
            }
          : {}),
      };
    }),
    tables: [...document.querySelectorAll('table')].slice(0, 10).map((t) => ({
      columns: [...t.querySelectorAll('thead th, tr:first-child th')]
        .map((th) => clean(th.textContent).slice(0, 40))
        .slice(0, 20),
      rows: t.querySelectorAll('tbody tr').length,
    })),
  };
}

/** Every string in a value, redacted. A plain search over JSON text would miss escaped secrets. */
function redactDeep<T>(value: T, redact: (s: string) => string): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, redactDeep(v, redact)]),
    ) as T;
  }
  return value;
}

const pathOf = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

async function readControls(session: Session, g: Guardrails): Promise<ExploredControl[]> {
  const all = session.page.locator(CONTROLS);
  const visible: number[] = await all
    .evaluateAll((els) =>
      els
        .map((e, i) => (((e as HTMLElement).checkVisibility?.() ?? true) ? i : -1))
        .filter((i) => i >= 0),
    )
    .catch(() => []);
  const out: ExploredControl[] = [];
  for (const i of visible.slice(0, MAX_CONTROLS)) {
    const d = await describeElement(all.nth(i), '').catch(() => undefined);
    if (!d) continue;
    // The accessible name: an aria-label wins over the visible text (an icon button shows only ✕).
    const name = (d.ariaLabel || d.text || d.value || d.title || d.name || d.id || '').slice(0, 80);
    if (!name) continue;
    const decision = assessAction(d, { action: 'click', mode: 'explore' }, g);
    out.push({
      name,
      ...(decision.outcome !== 'allowed'
        ? { risky: decision.reason.replace(/^risky element found, skipped: /, '') }
        : {}),
    });
  }
  return out;
}

export async function explore(opts: ExploreOptions): Promise<ExploreResult> {
  const started = Date.now();
  const deadline = started + opts.limits.maxSeconds * 1000;
  const session = await Session.launch({
    guardrails: opts.guardrails,
    baseURL: opts.baseURL,
    persona: opts.persona ?? 'anonymous',
    storageState: opts.storageState,
    env: opts.env,
    testIdAttribute: opts.testIdAttribute,
    launchArgs: opts.launchArgs,
  });
  const pages: ExploredPage[] = [];
  const skipped: Partial<Record<SkipReason, Set<string>>> = {};
  const moreLikeThis = new Map<string, Set<string>>();
  const visitsPerRoute = new Map<string, number>();
  const startUrl = new URL(opts.startPath ?? '/', opts.baseURL).toString();
  const queue: { url: string; depth: number }[] = [{ url: startUrl, depth: 0 }];
  const seen = new Set([startUrl]);
  let stoppedBecause: ExploreResult['stopped_because'] = 'done';

  try {
    while (queue.length > 0) {
      if (pages.length >= opts.limits.maxPages) {
        stoppedBecause = 'max_pages';
        break;
      }
      if (Date.now() > deadline) {
        stoppedBecause = 'max_seconds';
        break;
      }
      const { url, depth } = queue.shift() as { url: string; depth: number };
      const key = routeKey(url);
      const visits = visitsPerRoute.get(key) ?? 0;
      if (visits >= SAMPLES_PER_ROUTE) {
        moreLikeThis.set(key, (moreLikeThis.get(key) ?? new Set()).add(url));
        continue;
      }
      visitsPerRoute.set(key, visits + 1);

      let status: number | undefined;
      let error: string | undefined;
      try {
        const response = await session.page.goto(url, { timeout: 15_000 });
        status = response?.status();
        await session.settle();
      } catch (e) {
        error = (e as Error).message.split('\n')[0];
      }
      const here = session.page.url().startsWith('http') ? session.page.url() : url;
      const raw: RawPage = error
        ? { title: '', headings: [], links: [], forms: [], tables: [] }
        : await session.page
            .evaluate(readDom)
            .catch(() => ({ title: '', headings: [], links: [], forms: [], tables: [] }));
      const buttons = error ? [] : await readControls(session, opts.guardrails);

      const links: ExploredLink[] = [];
      for (const link of raw.links) {
        const decision = linkDecision(link, opts.baseURL, here);
        if (decision.follow) {
          links.push({ text: link.text ?? '', path: pathOf(decision.url) });
          if (depth < opts.limits.maxDepth && !seen.has(decision.url)) {
            seen.add(decision.url);
            queue.push({ url: decision.url, depth: depth + 1 });
          }
        } else if (decision.reason === 'same_page') {
          // Part of the page (often the navigation), just not worth visiting again.
          links.push({ text: link.text ?? '', path: pathOf(decision.url ?? here) });
        } else if (decision.reason !== 'not_http') {
          const where =
            decision.reason === 'external'
              ? (decision.url ?? link.href)
              : pathOf(decision.url ?? opts.baseURL);
          skipped[decision.reason] = (skipped[decision.reason] ?? new Set()).add(where);
          if (decision.reason !== 'external' && decision.url)
            links.push({ text: link.text ?? '', path: pathOf(decision.url) });
        }
      }
      const forms: ExploredForm[] = raw.forms.map((f) => {
        const actionPath = f.action ? new URL(f.action).pathname : undefined;
        return {
          ...f,
          ...(f.action ? { action: pathOf(f.action) } : {}),
          ...(actionPath && isRiskyPath(actionPath)
            ? { risky: `it submits to "${actionPath}"` }
            : {}),
        };
      });
      pages.push({
        path: pathOf(here),
        route: routeKey(here),
        depth,
        ...(status ? { status } : {}),
        title: raw.title,
        headings: raw.headings,
        links,
        buttons,
        forms,
        tables: raw.tables,
        ...(error ? { error } : {}),
      });
    }
    if (stoppedBecause === 'done' && queue.length > 0) stoppedBecause = 'max_pages';
  } finally {
    await session.close().catch(() => {});
  }

  const { layout, pages: content } = findLayout(pages);
  const result: ExploreResult = {
    version: 1,
    base_url: opts.baseURL,
    ...(opts.persona ? { persona: opts.persona } : {}),
    started_at: new Date(started).toISOString(),
    duration_ms: Date.now() - started,
    stopped_because: stoppedBecause,
    pages: content,
    layout,
    skipped: Object.fromEntries(
      Object.entries(skipped).map(([r, set]) => [r, [...(set ?? [])].slice(0, 20)]),
    ),
    more_like_this: Object.fromEntries([...moreLikeThis].map(([k, set]) => [k, set.size])),
    guardrail: session.log.notable.map((d) => ({ target: d.target, reason: d.reason })),
  };
  // A page often shows the signed-in user's email: keep the credentials out (ADR-0028).
  return redactDeep(result, (s) => session.redact(s));
}
