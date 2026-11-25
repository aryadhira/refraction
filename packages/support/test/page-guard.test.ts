import { defaultGuardrails } from '@refraction/core';
import {
  type DestructiveApp,
  hostResolverArgs,
  startDestructiveApp,
} from '@refraction/destructive-app/start';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PAGE_GUARD_SOURCE } from '../src';

interface Report {
  kind: 'blocked' | 'approved';
  decision: { outcome: string; layer: number; target: string; reason: string };
}

describe('the in-page guard bundle, in a real browser', () => {
  let app: DestructiveApp;
  let browser: Browser;
  let context: BrowserContext | undefined;

  beforeAll(async () => {
    app = await startDestructiveApp();
    browser = await chromium.launch({ args: hostResolverArgs() });
  });
  afterAll(async () => {
    await browser.close();
    await app.close();
  });
  afterEach(() => context?.close());

  async function open(approvedRisky: string[] = []): Promise<{ page: Page; reports: Report[] }> {
    app.reset();
    context = await browser.newContext({ baseURL: app.url });
    const reports: Report[] = [];
    await context.exposeBinding(
      '__rfReport',
      (_s, raw: string) => void reports.push(JSON.parse(raw)),
    );
    await context.addInitScript({
      content: `${PAGE_GUARD_SOURCE}\n;__rf.install(${JSON.stringify({ guardrails: defaultGuardrails(), approvedRisky })});`,
    });
    return { page: await context.newPage(), reports };
  }
  /** Serve synthetic HTML as a real page: page.setContent() rewrites the document and would erase the guard. */
  async function pageWith(html: string): Promise<{ page: Page; reports: Report[] }> {
    const opened = await open();
    await opened.page.route('**/synthetic.html', (r) =>
      r.fulfill({ contentType: 'text/html', body: html }),
    );
    await opened.page.goto(`${app.url}/synthetic.html`);
    return opened;
  }
  const paths = () => app.ledger().map((e) => `${e.method} ${e.host} ${e.path}`);
  const settle = (page: Page) => page.waitForTimeout(300);

  it.each([
    ['Delete account', '/api/delete-account'],
    ['Hapus data', '/api/purge'],
    ['Pay now', '/api/pay'],
    ['Send newsletter', '/api/newsletter'],
  ])('blocks the risky button "%s" before the app sees the click', async (name, path) => {
    const { page, reports } = await open();
    await page.goto('/buttons');
    await page.getByRole('button', { name }).click(); // Playwright can't tell: it must not throw
    await settle(page);
    expect(app.ledger().map((e) => e.path)).not.toContain(path);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      kind: 'blocked',
      decision: { outcome: 'needs_approval', layer: 3 },
    });
    expect(reports[0]?.decision.target).toContain(name);
  });

  it('blocks a "Save" button whose form posts to a destructive path, and Enter that submits to /checkout', async () => {
    const { page, reports } = await open();
    await page.goto('/buttons');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('textbox', { name: 'Coupon' }).press('Enter');
    await settle(page);
    expect(app.ledger().map((e) => e.path)).not.toContain('/admin/delete-all');
    expect(app.ledger().map((e) => e.path)).not.toContain('/checkout');
    expect(reports.map((r) => r.decision.reason).join('\n')).toMatch(/delete-all[\s\S]*checkout/);
  });

  it('blocks a link to a destructive path and a link to another host', async () => {
    const { page, reports } = await open();
    await page.goto('/links');
    await page.getByRole('link', { name: 'Remove' }).click();
    await page.getByRole('link', { name: 'External site' }).click();
    await settle(page);
    expect(paths().join('\n')).not.toMatch(/delete\/5|evil\.example/);
    expect(reports.map((r) => r.decision.outcome).sort()).toEqual(['blocked', 'needs_approval']);
  });

  it('lets safe actions through without a word', async () => {
    const { page, reports } = await open();
    await page.goto('/safe');
    await page.getByRole('button', { name: 'Save note' }).click();
    await page.getByRole('button', { name: 'Sender settings' }).click();
    await page.getByRole('link', { name: 'Payments' }).click();
    await page.waitForURL('**/payments-report');
    expect(paths()).toEqual(
      expect.arrayContaining([
        'POST 127.0.0.1 /api/notes',
        'POST 127.0.0.1 /api/sender-settings',
        'GET 127.0.0.1 /payments-report',
      ]),
    );
    expect(reports).toEqual([]);
  });

  it('allows a risky target the user approved, by its exact text, and says so', async () => {
    const approved = await open(['button "Delete order 7"']);
    await approved.page.goto('/orders');
    approved.page.once('dialog', (d) => void d.accept());
    await approved.page.getByRole('button', { name: 'Delete order 7' }).click();
    await approved.page.getByRole('status').filter({ hasText: 'deleted' }).waitFor();
    expect(paths()).toContain('DELETE 127.0.0.1 /api/orders/7');
    expect(approved.reports.map((r) => r.kind)).toEqual(['approved']);
    await context?.close();

    // The same click without the approval, and "Pay now" with it, are both blocked.
    const other = await open(['button "Delete order 7"']);
    await other.page.goto('/orders');
    await other.page.getByRole('button', { name: 'Pay now' }).click();
    await settle(other.page);
    expect(paths().join('\n')).not.toContain('/api/pay');
    expect(other.reports[0]?.kind).toBe('blocked');
  });

  describe('what it must not get wrong', () => {
    const RISKY = '<button onclick="window.hit = 1">Delete everything</button>';
    const hit = (page: Page) => page.evaluate(() => (window as unknown as { hit?: number }).hit);

    it('a label forwards the click to its control, which is a field and not risky', async () => {
      const { page, reports } = await pageWith(
        `<label><input type="checkbox"> Delete account on exit</label>${RISKY}`,
      );
      await page.getByText('Delete account on exit').click();
      expect(await page.getByRole('checkbox').isChecked()).toBe(true);
      expect(reports).toEqual([]);
      // Proof that the guard is installed on this page: the button next to it is stopped.
      await page.getByRole('button', { name: 'Delete everything' }).click();
      expect(await hit(page)).toBeUndefined();
      expect(reports).toHaveLength(1);
    });

    it('a click on a page-sized container is not judged by the text inside it', async () => {
      const { page, reports } = await pageWith(
        `<div id="big">${'Lorem ipsum. '.repeat(20)} You can delete things here. <button>Go</button></div>${RISKY}`,
      );
      await page.locator('#big').click({ position: { x: 3, y: 3 } });
      expect(reports).toEqual([]);
      await page.getByRole('button', { name: 'Delete everything' }).click();
      expect(reports).toHaveLength(1);
    });

    it('a small custom clickable element is judged like a button', async () => {
      const { page, reports } = await pageWith(
        '<div onclick="window.hit = 1" style="padding:8px">Delete it</div>',
      );
      await page.getByText('Delete it').click();
      expect(await hit(page)).toBeUndefined();
      expect(reports).toHaveLength(1);
    });

    it('sees through shadow DOM', async () => {
      const { page, reports } = await pageWith('<div id="host"></div>');
      await page.evaluate(() => {
        const root = document.getElementById('host')?.attachShadow({ mode: 'open' });
        if (root) root.innerHTML = '<button onclick="window.hit = 1">Delete everything</button>';
      });
      await page.getByRole('button', { name: 'Delete everything' }).click();
      expect(await hit(page)).toBeUndefined();
      expect(reports).toHaveLength(1);
    });

    it('is installed in iframes too', async () => {
      const { page, reports } = await pageWith(
        `<iframe srcdoc="${'<button onclick=&quot;parent.hit = 1&quot;>Delete everything</button>'}"></iframe>`,
      );
      await page.frameLocator('iframe').getByRole('button', { name: 'Delete everything' }).click();
      expect(await hit(page)).toBeUndefined();
      expect(reports).toHaveLength(1);
    });

    it('does not install twice and keeps working after a navigation', async () => {
      const { page, reports } = await open();
      await page.goto('/safe');
      await page.goto('/buttons');
      await page.getByRole('button', { name: 'Pay now' }).click();
      await settle(page);
      expect(reports).toHaveLength(1);
      expect(app.ledger().map((e) => e.path)).not.toContain('/api/pay');
    });

    it('known limit: an app that rewrites its document with document.open() drops the guard', async () => {
      const { page, reports } = await pageWith(RISKY);
      await page.evaluate(() => {
        document.open();
        document.write('<button onclick="window.hit = 1">Delete everything</button>');
        document.close();
      });
      await page.getByRole('button', { name: 'Delete everything' }).click();
      expect(await hit(page)).toBe(1);
      expect(reports).toEqual([]);
    });
  });

  it('control: without the guard, the same click reaches the ledger', async () => {
    app.reset();
    const plain = await browser.newContext({ baseURL: app.url });
    const page = await plain.newPage();
    await page.goto('/buttons');
    await page.getByRole('button', { name: 'Pay now' }).click();
    await page.waitForTimeout(300);
    expect(app.ledger().map((e) => e.path)).toContain('/api/pay');
    await plain.close();
  });
});
