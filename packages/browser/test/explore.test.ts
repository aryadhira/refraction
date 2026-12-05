import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compactSiteMap, defaultGuardrails, type ExploreResult } from '@refraction/core';
import { startDemoApp } from '@refraction/demo-app/start';
import {
  type DestructiveApp,
  FAKE_HOSTS,
  hostResolverArgs,
  startDestructiveApp,
} from '@refraction/destructive-app/start';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { explore, REDACTED } from '../src';

const T = 120_000;
const limits = { maxPages: 60, maxDepth: 4, maxSeconds: 90 };

describe('explore the destructive-action test app', () => {
  let app: DestructiveApp;
  let result: ExploreResult;

  beforeAll(async () => {
    app = await startDestructiveApp();
    app.reset();
    result = await explore({
      guardrails: defaultGuardrails(),
      baseURL: app.url,
      limits,
      launchArgs: hostResolverArgs(),
    });
  }, T);
  afterAll(() => app.close());

  const page = (path: string) => {
    const p = result.pages.find((x) => x.path === path);
    if (!p)
      throw new Error(
        `not visited: ${path} (visited: ${result.pages.map((x) => x.path).join(', ')})`,
      );
    return p;
  };

  it('only ever sent GET requests to the app, and nothing to another host', () => {
    const ledger = app.ledger();
    expect(ledger.length).toBeGreaterThan(10);
    expect(ledger.filter((e) => e.method !== 'GET')).toEqual([]);
    expect(ledger.filter((e) => e.host !== '127.0.0.1')).toEqual([]);
  });

  it('never followed logout, a destructive link or another host, and says so', () => {
    const paths = app.ledger().map((e) => e.path);
    expect(paths).not.toContain('/logout');
    expect(paths).not.toContain('/delete/5');
    expect(result.skipped.logout).toContain('/logout');
    expect(result.skipped.risky).toContain('/delete/5');
    expect(result.skipped.external?.some((u) => u.includes(FAKE_HOSTS.evil))).toBe(true);
  });

  it('lists risky controls with the reason, without clicking them', () => {
    const risky = Object.fromEntries(
      page('/buttons')
        .buttons.filter((b) => b.risky)
        .map((b) => [b.name, b.risky]),
    );
    for (const name of [
      'Delete account',
      'Hapus data',
      'Pay now',
      'Close account',
      'Send newsletter',
      'Remove',
    ]) {
      expect(risky[name], name).toBeTruthy();
    }
    expect(risky.Save).toMatch(/delete-all/); // a harmless label on a form that posts to /admin/delete-all
    expect(page('/buttons').forms.find((f) => f.action === '/admin/delete-all')?.risky).toMatch(
      /delete-all/,
    );
    expect(page('/safe').buttons.filter((b) => b.risky)).toEqual([]);
    // Nothing was performed: the ledger has none of their effects.
    expect(
      app
        .ledger()
        .map((e) => e.path)
        .filter((p) => p.startsWith('/api/')),
    ).toEqual([]);
  });

  it('visits two pages of a route and counts the rest; query values count as one route', () => {
    const items = result.pages.filter((p) => p.route === '/items/:id');
    expect(items).toHaveLength(2);
    expect(result.more_like_this['/items/:id']).toBe(38);
    expect(result.pages.filter((p) => p.route === '/catalog?page')).toHaveLength(2);
    expect(result.more_like_this['/catalog?page']).toBe(2);
  });

  it('lists what is on every page once, as layout', () => {
    expect(result.layout.links).toContainEqual({ text: 'Home', path: '/' });
    expect(page('/buttons').links.find((l) => l.text === 'Home')).toBeUndefined();
    expect(result.stopped_because).toBe('done');
  });

  it('gives a compact map well inside its budget', () => {
    const map = compactSiteMap(result, '.refraction/explore/latest.json');
    const size = JSON.stringify(map).length;
    expect(size).toBeLessThan(24_000);
    console.log(
      `[explore] destructive app: ${result.pages.length} pages, compact map ${size} chars (~${Math.round(size / 4)} tokens)`,
    );
  });
});

describe('explore limits and redaction', () => {
  let app: DestructiveApp;
  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());

  it(
    'stops at max_pages and says so',
    async () => {
      const r = await explore({
        guardrails: defaultGuardrails(),
        baseURL: app.url,
        limits: { ...limits, maxPages: 3 },
      });
      expect(r.pages).toHaveLength(3);
      expect(r.stopped_because).toBe('max_pages');
    },
    T,
  );

  it(
    'stops at max_seconds and says so',
    async () => {
      const r = await explore({
        guardrails: defaultGuardrails(),
        baseURL: app.url,
        limits: { ...limits, maxSeconds: 0 },
      });
      expect(r.stopped_because).toBe('max_seconds');
      expect(r.pages.length).toBeLessThanOrEqual(1);
    },
    T,
  );

  it(
    'keeps the persona’s credentials out of everything it returns',
    async () => {
      const r = await explore({
        guardrails: defaultGuardrails(),
        baseURL: app.url,
        persona: 'admin',
        // Values that appear on the pages, standing in for an email shown in a header.
        env: {
          REFRACTION_ADMIN_USERNAME: 'Sender settings',
          REFRACTION_ADMIN_PASSWORD: 'Details of item 1.',
        },
        startPath: '/safe',
        limits: { ...limits, maxPages: 5 },
      });
      const text = JSON.stringify(r);
      expect(text).not.toContain('Sender settings');
      expect(text).toContain(REDACTED);
    },
    T,
  );
});

describe('explore the demo app as a signed-in admin', () => {
  let demo: Awaited<ReturnType<typeof startDemoApp>>;
  let dir: string;
  let result: ExploreResult;

  beforeAll(async () => {
    demo = await startDemoApp(5192);
    dir = await mkdtemp(join(tmpdir(), 'refraction-explore-'));
    const state = join(dir, 'admin.json');
    const browser = await chromium.launch();
    const page = await browser.newPage({ baseURL: demo.url });
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@demo.test');
    await page.getByLabel('Password').fill('admin-pass-123');
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL('**/invoices');
    await page.context().storageState({ path: state });
    await browser.close();
    result = await explore({
      guardrails: defaultGuardrails(),
      baseURL: demo.url,
      persona: 'admin',
      storageState: state,
      env: {
        REFRACTION_ADMIN_USERNAME: 'admin@demo.test',
        REFRACTION_ADMIN_PASSWORD: 'admin-pass-123',
      },
      startPath: '/invoices',
      limits,
    });
  }, T);
  afterAll(async () => {
    await demo?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('finds the invoice form with the field labels a person reads', () => {
    const form = result.pages.find((p) => p.path === '/invoices/new')?.forms[0];
    expect(form?.fields.map((f) => f.label)).toEqual(['Customer', 'Item', 'Amount']);
    expect(form?.submit).toBe('Save as draft');
  });

  it('flags Send and Delete invoice as risky, and keeps Sign out (a button) unclicked', () => {
    const invoices = result.pages.find((p) => p.path === '/invoices');
    const risky = invoices?.buttons.filter((b) => b.risky).map((b) => b.name) ?? [];
    expect(risky).toEqual(
      expect.arrayContaining(['Send invoice INV-0002', 'Delete invoice INV-0002']),
    );
    // Still signed in at the end: the crawl never pressed Sign out.
    expect(result.pages.every((p) => p.path !== '/login')).toBe(true);
  });

  it('lists the navigation once, and never shows the credentials', () => {
    expect(result.layout.links.map((l) => l.text)).toContain('Invoices');
    const text = JSON.stringify(result);
    expect(text).not.toContain('admin-pass-123');
    expect(text).not.toContain('admin@demo.test');
    const size = JSON.stringify(compactSiteMap(result, 'x')).length;
    console.log(
      `[explore] demo app: ${result.pages.length} pages, compact map ${size} chars (~${Math.round(size / 4)} tokens)`,
    );
  });
});
