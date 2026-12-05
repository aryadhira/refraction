import { isRiskyPath } from './guardrails/network';

/**
 * Pure helpers for `refraction_explore` (ADR-0029): which links a crawl follows, how URLs collapse into
 * routes, what counts as layout, and the compact site map with its size budget. The crawl itself only
 * ever navigates to links it found; these rules decide which.
 */

export type SkipReason = 'logout' | 'risky' | 'download' | 'external' | 'not_http' | 'same_page';

export interface LinkInput {
  href: string;
  text?: string;
  /** The link has a `download` attribute. */
  download?: boolean;
}

export type LinkDecision =
  | { follow: true; url: string }
  | { follow: false; reason: SkipReason; url?: string };

const LOGOUT_PATH = /(?:^|\/)(?:log-?out|sign-?out|log-?off|sign-?off|keluar)(?:\/|$)/i;
const LOGOUT_TEXT = /^\s*(?:log\s*out|logout|sign\s*out|signout|sign\s*off|log\s*off|keluar)\b/i;
const DOWNLOAD_EXT =
  /\.(?:pdf|zip|csv|tsv|xlsx?|docx?|pptx?|tar|gz|tgz|rar|7z|dmg|exe|msi|apk|mp4|mp3|mov|wav|png|jpe?g|gif|svg|webp|ico)$/i;

/** Decide whether a crawl follows a link found on `currentUrl`. */
export function linkDecision(
  link: LinkInput,
  baseUrl: string,
  currentUrl: string = baseUrl,
): LinkDecision {
  let url: URL;
  try {
    url = new URL(link.href, currentUrl);
  } catch {
    return { follow: false, reason: 'not_http' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return { follow: false, reason: 'not_http' };
  url.hash = '';
  const href = url.toString();
  if (url.origin !== new URL(baseUrl).origin)
    return { follow: false, reason: 'external', url: href };
  const current = new URL(currentUrl);
  current.hash = '';
  if (href === current.toString()) return { follow: false, reason: 'same_page', url: href };
  if (link.download || DOWNLOAD_EXT.test(url.pathname))
    return { follow: false, reason: 'download', url: href };
  // Following a logout link would sign the crawl out for every page after it.
  if (LOGOUT_PATH.test(url.pathname) || LOGOUT_TEXT.test(link.text ?? '')) {
    return { follow: false, reason: 'logout', url: href };
  }
  if (isRiskyPath(url.pathname)) return { follow: false, reason: 'risky', url: href };
  return { follow: true, url: href };
}

const ID_SEGMENT =
  /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i;

/** `/invoices/12/edit` becomes `/invoices/:id/edit`. Slugs are left alone. */
export function routeTemplate(pathname: string): string {
  return pathname
    .split('/')
    .map((s) => (ID_SEGMENT.test(s) ? ':id' : s))
    .join('/');
}

/** The route a URL belongs to: its template, plus the names (not values) of its query parameters. */
export function routeKey(url: string): string {
  const u = new URL(url);
  const keys = [...new Set([...u.searchParams.keys()])].sort();
  return routeTemplate(u.pathname) + (keys.length ? `?${keys.join('&')}` : '');
}

export interface ExploredControl {
  name: string;
  /** Why it looks risky, when it does: it is listed, never clicked. */
  risky?: string;
}
export interface ExploredField {
  label?: string;
  type: string;
  name?: string;
  required?: boolean;
}
export interface ExploredForm {
  action?: string;
  method?: string;
  fields: ExploredField[];
  submit?: string;
  risky?: string;
}
export interface ExploredLink {
  text: string;
  path: string;
}
export interface ExploredPage {
  path: string;
  route: string;
  depth: number;
  status?: number;
  title: string;
  headings: string[];
  links: ExploredLink[];
  buttons: ExploredControl[];
  forms: ExploredForm[];
  tables: { columns: string[]; rows: number }[];
  error?: string;
}
export type StopReason = 'done' | 'max_pages' | 'max_seconds';
export interface ExploreResult {
  version: 1;
  base_url: string;
  persona?: string;
  started_at: string;
  duration_ms: number;
  stopped_because: StopReason;
  pages: ExploredPage[];
  layout: { links: ExploredLink[]; buttons: ExploredControl[] };
  /** Paths that were not followed, by reason. */
  skipped: Partial<Record<SkipReason, string[]>>;
  /** Routes with more URLs than were visited: how many more. */
  more_like_this: Record<string, number>;
  /** Guardrail decisions that stopped something during the crawl. */
  guardrail: { target: string; reason: string }[];
}

/**
 * What is on most pages is navigation, not content: a link or button found on at least `share` of
 * the pages (and on two or more) is layout. It is listed once and removed from the pages.
 */
export function findLayout(pages: ExploredPage[], share = 0.6) {
  const linkKey = (l: ExploredLink) => `${l.text}\u0000${l.path}`;
  const linkCount = new Map<string, number>();
  const buttonCount = new Map<string, number>();
  for (const p of pages) {
    for (const k of new Set(p.links.map(linkKey))) linkCount.set(k, (linkCount.get(k) ?? 0) + 1);
    for (const k of new Set(p.buttons.map((b) => b.name)))
      buttonCount.set(k, (buttonCount.get(k) ?? 0) + 1);
  }
  const common = (n: number) => n >= 2 && n / Math.max(1, pages.length) >= share;
  const layoutLinks = new Set([...linkCount].filter(([, n]) => common(n)).map(([k]) => k));
  const layoutButtons = new Set([...buttonCount].filter(([, n]) => common(n)).map(([k]) => k));
  const layout = {
    links: [...layoutLinks].map((k) => {
      const [text, path] = k.split('\u0000');
      return { text: text ?? '', path: path ?? '' };
    }),
    buttons: pages
      .flatMap((p) => p.buttons)
      .filter(
        (b, i, all) => layoutButtons.has(b.name) && all.findIndex((x) => x.name === b.name) === i,
      ),
  };
  const stripped = pages.map((p) => ({
    ...p,
    links: p.links.filter((l) => !layoutLinks.has(linkKey(l))),
    buttons: p.buttons.filter((b) => !layoutButtons.has(b.name)),
  }));
  return { layout, pages: stripped };
}

export const SITE_MAP_BUDGET_CHARS = 24_000;

/**
 * The tool result: one entry per route, small enough for a model to read (about 6,000 tokens). Routes
 * that don't fit are counted and the full data is in `fullDataPath`.
 */
export function compactSiteMap(
  result: ExploreResult,
  fullDataPath: string,
  budget = SITE_MAP_BUDGET_CHARS,
) {
  const byRoute = new Map<string, ExploredPage[]>();
  for (const p of result.pages) byRoute.set(p.route, [...(byRoute.get(p.route) ?? []), p]);

  const skipped = Object.fromEntries(
    Object.entries(result.skipped)
      .filter(([reason, paths]) => reason !== 'same_page' && (paths?.length ?? 0) > 0)
      .map(([reason, paths]) => [
        reason,
        { count: paths?.length ?? 0, examples: (paths ?? []).slice(0, 3) },
      ]),
  );
  const map: Record<string, unknown> = {
    base_url: result.base_url,
    ...(result.persona ? { persona: result.persona } : { persona: '(not signed in)' }),
    pages_visited: result.pages.length,
    stopped_because: result.stopped_because,
    layout: {
      links: result.layout.links.map((l) => `${l.text} → ${l.path}`),
      buttons: result.layout.buttons.map((b) =>
        b.risky ? `${b.name} (risky: ${b.risky})` : b.name,
      ),
    },
    routes: [] as unknown[],
    skipped,
    ...(result.guardrail.length ? { guardrail: result.guardrail.slice(0, 10) } : {}),
    full_data: fullDataPath,
  };
  const routes = map.routes as unknown[];
  let left = 0;
  for (const [route, pages] of byRoute) {
    const p = pages[0] as ExploredPage;
    const entry = {
      route,
      sample: p.path,
      ...(p.title ? { title: p.title } : {}),
      ...(p.headings[0] ? { heading: p.headings[0] } : {}),
      ...(p.status && p.status >= 400 ? { status: p.status } : {}),
      ...(p.error ? { error: p.error } : {}),
      ...(p.forms.length
        ? {
            forms: p.forms.map((f) => ({
              fields: f.fields.map((x) => x.label ?? x.name ?? x.type),
              ...(f.submit ? { submit: f.submit } : {}),
              ...(f.risky ? { risky: f.risky } : {}),
            })),
          }
        : {}),
      ...(p.buttons.some((b) => !b.risky)
        ? {
            buttons: p.buttons
              .filter((b) => !b.risky)
              .slice(0, 12)
              .map((b) => b.name),
          }
        : {}),
      ...(p.buttons.some((b) => b.risky)
        ? {
            risky: p.buttons
              .filter((b) => b.risky)
              .slice(0, 12)
              .map((b) => ({ name: b.name, reason: b.risky })),
          }
        : {}),
      ...(p.tables.length
        ? { tables: p.tables.map((t) => `${t.columns.join(' | ')} (${t.rows} rows)`) }
        : {}),
      ...(result.more_like_this[route] ? { more_like_this: result.more_like_this[route] } : {}),
    };
    routes.push(entry);
    if (JSON.stringify(map).length > budget) {
      routes.pop();
      left = byRoute.size - routes.length;
      break;
    }
  }
  if (left > 0) {
    map.routes_not_shown = left;
    map.note = `${left} more routes are in ${fullDataPath}; read it for the details.`;
  }
  return map;
}
