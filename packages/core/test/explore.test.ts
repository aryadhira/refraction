import { describe, expect, it } from 'vitest';
import {
  compactSiteMap,
  type ExploredPage,
  type ExploreResult,
  findLayout,
  linkDecision,
  routeKey,
  routeTemplate,
} from '../src';

const BASE = 'http://localhost:3000';

describe('linkDecision', () => {
  const d = (href: string, text?: string, download?: boolean) =>
    linkDecision({ href, text, download }, BASE, `${BASE}/home`);

  it('follows same-origin pages, without the hash', () => {
    expect(d('/invoices')).toEqual({ follow: true, url: `${BASE}/invoices` });
    expect(d('invoices/new#top')).toEqual({ follow: true, url: `${BASE}/invoices/new` });
    expect(d(`${BASE}/settings?tab=team`)).toEqual({
      follow: true,
      url: `${BASE}/settings?tab=team`,
    });
  });

  it.each([
    ['/logout', undefined],
    ['/auth/log-out', undefined],
    ['/signout', undefined],
    ['/users/sign-out', undefined],
    ['/logoff', undefined],
    ['/keluar', undefined],
    ['/session/end', 'Sign out'],
    ['/session/end', 'Log out'],
    ['/session/end', 'Keluar'],
  ])('never follows a logout link: %s %s', (href, text) => {
    expect(d(href, text)).toMatchObject({ follow: false, reason: 'logout' });
  });

  it.each(['/delete/5', '/invoices/5/delete', '/checkout', '/account/remove-all', '/pay'])(
    'never follows a destructive path: %s',
    (href) => {
      expect(d(href)).toMatchObject({ follow: false, reason: 'risky' });
    },
  );

  it('skips downloads, other origins, non-http links and the page itself', () => {
    expect(d('/export')).toMatchObject({ follow: true });
    expect(d('/export', 'Export', true)).toMatchObject({ follow: false, reason: 'download' });
    for (const f of ['/report.pdf', '/data.CSV', '/files/a.zip', '/logo.png'])
      expect(d(f)).toMatchObject({ reason: 'download' });
    expect(d('https://evil.example/x')).toMatchObject({ follow: false, reason: 'external' });
    expect(d('http://localhost:4000/x')).toMatchObject({ reason: 'external' });
    for (const f of ['mailto:a@b.c', 'tel:+62123', 'javascript:void(0)'])
      expect(d(f)).toMatchObject({ reason: 'not_http' });
    expect(d('#section')).toMatchObject({ reason: 'same_page' });
    expect(d('/home')).toMatchObject({ reason: 'same_page' });
  });

  it('does not take a "Payments" or "Log" link for something it is not', () => {
    expect(d('/payments-report', 'Payments')).toMatchObject({ follow: true });
    expect(d('/logs', 'Logs')).toMatchObject({ follow: true });
    expect(d('/login', 'Log in')).toMatchObject({ follow: true });
  });
});

describe('routeTemplate and routeKey', () => {
  it.each([
    ['/invoices/12', '/invoices/:id'],
    ['/invoices/12/edit', '/invoices/:id/edit'],
    ['/u/3f2c9a1e-7b4d-4c2a-9e1f-0a1b2c3d4e5f', '/u/:id'],
    ['/c/9f86d081884c7d65', '/c/:id'],
    ['/blog/my-first-post', '/blog/my-first-post'],
    ['/v2/items', '/v2/items'],
    ['/', '/'],
  ])('%s → %s', (path, template) => {
    expect(routeTemplate(path)).toBe(template);
  });

  it('counts query parameters by name, not value', () => {
    expect(routeKey(`${BASE}/catalog?page=2`)).toBe('/catalog?page');
    expect(routeKey(`${BASE}/catalog?page=40`)).toBe('/catalog?page');
    expect(routeKey(`${BASE}/catalog?sort=a&page=2`)).toBe('/catalog?page&sort');
    expect(routeKey(`${BASE}/catalog`)).toBe('/catalog');
  });
});

const page = (path: string, over: Partial<ExploredPage> = {}): ExploredPage => ({
  path,
  route: routeTemplate(path),
  depth: 0,
  title: 'App',
  headings: [],
  links: [],
  buttons: [],
  forms: [],
  tables: [],
  ...over,
});

describe('findLayout', () => {
  const nav = [
    { text: 'Home', path: '/' },
    { text: 'Invoices', path: '/invoices' },
  ];
  it('takes what is on most pages out of the pages and lists it once', () => {
    const pages = [
      page('/a', {
        links: [...nav, { text: 'Only A', path: '/x' }],
        buttons: [{ name: 'Sign out' }],
      }),
      page('/b', { links: nav, buttons: [{ name: 'Sign out' }, { name: 'Save' }] }),
      page('/c', { links: nav, buttons: [{ name: 'Sign out' }] }),
    ];
    const { layout, pages: stripped } = findLayout(pages);
    expect(layout.links).toEqual(nav);
    expect(layout.buttons).toEqual([{ name: 'Sign out' }]);
    expect(stripped[0]?.links).toEqual([{ text: 'Only A', path: '/x' }]);
    expect(stripped[1]?.buttons).toEqual([{ name: 'Save' }]);
  });

  it('needs at least two pages and the share', () => {
    expect(findLayout([page('/a', { links: nav })]).layout.links).toEqual([]);
    const pages = [page('/a', { links: nav }), page('/b'), page('/c'), page('/d')];
    expect(findLayout(pages).layout.links).toEqual([]);
  });
});

describe('compactSiteMap', () => {
  const result = (pages: ExploredPage[]): ExploreResult => ({
    version: 1,
    base_url: BASE,
    persona: 'admin',
    started_at: '2026-12-05T10:00:00.000Z',
    duration_ms: 1000,
    stopped_because: 'done',
    pages,
    layout: { links: [{ text: 'Home', path: '/' }], buttons: [] },
    skipped: { logout: ['/logout'], risky: ['/delete/5', '/checkout'], same_page: ['/'] },
    more_like_this: { '/items/:id': 38 },
    guardrail: [],
  });

  it('gives one entry per route with forms as labels, risky controls with the reason, and what was skipped', () => {
    const map = compactSiteMap(
      result([
        page('/items/1', { title: 'Item 1', headings: ['Item 1'] }),
        page('/items/2'),
        page('/invoices/new', {
          forms: [
            {
              fields: [
                { label: 'Customer', type: 'select-one' },
                { label: 'Amount', type: 'number' },
              ],
              submit: 'Save as draft',
            },
          ],
          buttons: [
            { name: 'Cancel' },
            { name: 'Delete draft', risky: 'it matches the risky word "delete"' },
          ],
        }),
      ]),
      '.refraction/explore/latest.json',
    );
    const routes = map.routes as Record<string, unknown>[];
    expect(routes.map((r) => r.route)).toEqual(['/items/:id', '/invoices/new']);
    expect(routes[0]).toMatchObject({ sample: '/items/1', heading: 'Item 1', more_like_this: 38 });
    expect(routes[1]).toMatchObject({
      forms: [{ fields: ['Customer', 'Amount'], submit: 'Save as draft' }],
      buttons: ['Cancel'],
      risky: [{ name: 'Delete draft', reason: 'it matches the risky word "delete"' }],
    });
    expect(map.skipped).toEqual({
      logout: { count: 1, examples: ['/logout'] },
      risky: { count: 2, examples: ['/delete/5', '/checkout'] },
    });
    expect(map).toMatchObject({
      persona: 'admin',
      pages_visited: 3,
      full_data: '.refraction/explore/latest.json',
    });
  });

  it('stays under its budget and says how many routes are only in the file', () => {
    const pages = Array.from({ length: 300 }, (_, i) =>
      page(`/section-${i}/overview`, {
        title: `Section ${i}`,
        headings: [`Section ${i} overview with a long heading`],
      }),
    );
    const map = compactSiteMap(result(pages), '.refraction/explore/latest.json', 6000);
    expect(JSON.stringify(map).length).toBeLessThanOrEqual(6000 + 200);
    expect(map.routes_not_shown).toBeGreaterThan(0);
    expect(map.note).toMatch(/more routes are in \.refraction\/explore\/latest\.json/);
  });
});
