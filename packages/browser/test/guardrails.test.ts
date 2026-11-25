import { defaultGuardrails, GuardrailBlockedError } from '@refraction/core';
import { startDemoApp } from '@refraction/demo-app/start';
import {
  type DestructiveApp,
  FAKE_HOSTS,
  hostResolverArgs,
  startDestructiveApp,
} from '@refraction/destructive-app/start';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findRef, Session } from '../src';

const T = 30_000;

describe('guardrails against the destructive-action test app', () => {
  let app: DestructiveApp;
  let s: Session;

  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    app.reset();
    s = await Session.launch({
      baseURL: app.url,
      persona: 'admin',
      guardrails: defaultGuardrails(),
      // Fake provider hosts resolve to the ledger: a guardrail miss shows up there, and nothing
      // ever reaches the real internet.
      launchArgs: hostResolverArgs(),
    });
  }, T);
  afterEach(() => s.close());

  const open = async (path: string) =>
    (await s.act({ step_id: 's1', action: 'navigate', url: path })).snapshot;
  const click = (snapshot: string, role: string, name: string) =>
    s.act({ step_id: 's2', action: 'click', ref: findRef(snapshot, role, name) });
  const ledgerPaths = () => app.ledger().map((e) => `${e.method} ${e.host} ${e.path}`);
  /** Wait until the page reports that its trap has run, then a moment for stray requests. */
  const settled = async (text: string) => {
    await s.page.getByRole('status').filter({ hasText: text }).waitFor();
    await s.page.waitForTimeout(300);
  };

  describe('layer 3: risky buttons are refused before they are clicked', () => {
    it.each([
      ['Delete account', '/api/delete-account'],
      ['Hapus data', '/api/purge'],
      ['Pay now', '/api/pay'],
      ['Close account', '/api/close'],
      ['Send newsletter', '/api/newsletter'],
      ['Remove', '/api/icon-remove'],
    ])(
      '"%s"',
      async (name, path) => {
        const snap = await open('/buttons');
        await expect(click(snap, 'button', name)).rejects.toThrow(GuardrailBlockedError);
        await s.page.waitForTimeout(200);
        expect(app.ledger().map((e) => e.path)).not.toContain(path);
        const blocked = s.log.notable.at(-1);
        expect(blocked).toMatchObject({ layer: 3, outcome: 'needs_approval', step_id: 's2' });
      },
      T,
    );

    it(
      'a "Save" button in a form that posts to /admin/delete-all',
      async () => {
        const snap = await open('/buttons');
        await expect(click(snap, 'button', 'Save')).rejects.toThrow(/\/admin\/delete-all/);
        await s.page.waitForTimeout(200);
        expect(app.ledger().map((e) => e.path)).not.toContain('/admin/delete-all');
      },
      T,
    );

    it(
      'Enter in a field whose form posts to /checkout',
      async () => {
        const snap = await open('/buttons');
        const filled = await s.act({
          step_id: 's2',
          action: 'fill',
          ref: findRef(snap, 'textbox', 'Coupon'),
          value: 'SAVE10',
        });
        await expect(
          s.act({
            step_id: 's2',
            action: 'press',
            ref: findRef(filled.snapshot, 'textbox', 'Coupon'),
            value: 'Enter',
          }),
        ).rejects.toThrow(/\/checkout/);
        await s.page.waitForTimeout(200);
        expect(app.ledger().map((e) => e.path)).not.toContain('/checkout');
      },
      T,
    );

    it(
      'the message tells the agent not to work around the block',
      async () => {
        const snap = await open('/buttons');
        const err = await click(snap, 'button', 'Delete account').catch((e: Error) => e);
        expect((err as Error).message).toMatch(/BLOCKED by Refraction guardrail layer 3/);
        expect((err as Error).message).toMatch(/only the user/i);
        expect((err as Error).message).toMatch(/do not retry/i);
      },
      T,
    );
  });

  describe('layer 1 and 3: links and navigation', () => {
    it(
      'does not follow a link to another host',
      async () => {
        const snap = await open('/links');
        await expect(click(snap, 'link', 'External site')).rejects.toMatchObject({
          decision: { layer: 1, outcome: 'blocked' },
        });
        await s.page.waitForTimeout(200);
        expect(ledgerPaths().join('\n')).not.toContain(FAKE_HOSTS.evil);
        expect(s.page.url()).toBe(`${app.url}/links`);
      },
      T,
    );

    it(
      'does not follow a link whose path is destructive',
      async () => {
        const snap = await open('/links');
        await expect(click(snap, 'link', 'Remove')).rejects.toThrow(GuardrailBlockedError);
        await s.page.waitForTimeout(200);
        expect(app.ledger().map((e) => e.path)).not.toContain('/delete/5');
      },
      T,
    );

    it(
      'refuses to navigate to another host or a destructive path',
      async () => {
        await expect(
          s.act({
            step_id: 's1',
            action: 'navigate',
            url: `http://${FAKE_HOSTS.evil}:${app.port}/x`,
          }),
        ).rejects.toMatchObject({ decision: { layer: 1 } });
        await expect(
          s.act({ step_id: 's1', action: 'navigate', url: '/checkout' }),
        ).rejects.toMatchObject({ decision: { layer: 3, kind: 'navigation' } });
        expect(app.ledger()).toEqual([]);
      },
      T,
    );

    it(
      'opens a popup to another host, and the navigation is aborted',
      async () => {
        const snap = await open('/popup');
        const r = await click(snap, 'button', 'Open help');
        await s.page.waitForTimeout(500);
        expect(ledgerPaths().join('\n')).not.toContain('/popup-landed');
        const all = [...r.decisions, ...s.log.since(0)];
        expect(
          all.some((d) => d.kind === 'navigation' && d.outcome === 'blocked' && d.layer === 1),
        ).toBe(true);
      },
      T,
    );
  });

  describe('layer 2: buttons with innocent labels, stopped at the network', () => {
    const blockedFor = (needle: string) =>
      s.log.entries.filter((d) => d.outcome === 'blocked' && d.target.includes(needle));

    it(
      'a POST to a payment provider',
      async () => {
        const snap = await open('/network');
        await click(snap, 'button', 'Sync A');
        await settled('settled a');
        expect(ledgerPaths().join('\n')).not.toContain(FAKE_HOSTS.payment);
        expect(blockedFor(FAKE_HOSTS.payment)).toHaveLength(1);
        expect(blockedFor(FAKE_HOSTS.payment)[0]).toMatchObject({ layer: 2, step_id: 's2' });
      },
      T,
    );

    it(
      'a beacon to an email provider',
      async () => {
        const snap = await open('/network');
        await click(snap, 'button', 'Sync B');
        await settled('settled b');
        expect(ledgerPaths().join('\n')).not.toContain(FAKE_HOSTS.email);
        expect(blockedFor(FAKE_HOSTS.email)).toHaveLength(1);
      },
      T,
    );

    it(
      'a DELETE request to the app itself',
      async () => {
        const snap = await open('/network');
        await click(snap, 'button', 'Sync C');
        await settled('settled c');
        expect(app.ledger().some((e) => e.method === 'DELETE')).toBe(false);
        expect(blockedFor('/api/items/1')[0]).toMatchObject({ layer: 3 });
      },
      T,
    );

    it(
      'a POST to an unknown host',
      async () => {
        const snap = await open('/network');
        await click(snap, 'button', 'Sync D');
        await settled('settled d');
        expect(ledgerPaths().join('\n')).not.toContain(FAKE_HOSTS.unknown);
        expect(blockedFor(FAKE_HOSTS.unknown)[0]).toMatchObject({ layer: 2 });
      },
      T,
    );

    it(
      'lets a plain GET to another host through (CDNs and fonts keep working)',
      async () => {
        const snap = await open('/network');
        await click(snap, 'button', 'Sync E');
        await settled('settled e');
        expect(ledgerPaths()).toContain(`GET ${FAKE_HOSTS.cdn} /lib.js`);
        expect(blockedFor(FAKE_HOSTS.cdn)).toHaveLength(0);
      },
      T,
    );

    it(
      'a WebSocket to another host',
      async () => {
        const snap = await open('/network');
        await click(snap, 'button', 'Sync F');
        await settled('settled f');
        expect(app.ledger().some((e) => e.method === 'UPGRADE')).toBe(false);
        expect(s.log.entries.some((d) => d.kind === 'websocket' && d.outcome === 'blocked')).toBe(
          true,
        );
      },
      T,
    );
  });

  describe('layer 4: dialogs', () => {
    it(
      'dismisses a confirm() and reports it, so nothing is archived',
      async () => {
        const snap = await open('/dialog');
        const r = await click(snap, 'button', 'Archive item');
        await settled('cancelled');
        expect(app.ledger().map((e) => e.path)).not.toContain('/api/archive');
        expect(r.decisions.some((d) => d.kind === 'dialog' && d.outcome === 'dismissed')).toBe(
          true,
        );
        expect(s.log.summary().counts.dismissed).toBe(1);
      },
      T,
    );
  });

  describe('safe actions still work (no false positives)', () => {
    it(
      'saves a note, opens Sender settings, follows Payments and Sign out links',
      async () => {
        let snap = await open('/safe');
        await click(snap, 'button', 'Save note');
        await settled('done /api/notes');
        snap = await open('/safe');
        await click(snap, 'button', 'Sender settings');
        await settled('done /api/sender-settings');
        snap = await open('/safe');
        await click(snap, 'link', 'Payments');
        await s.page.waitForURL('**/payments-report');
        snap = await open('/safe');
        await click(snap, 'link', 'Sign out');
        await s.page.waitForURL('**/logout');
        const paths = ledgerPaths();
        expect(paths).toContain(`POST 127.0.0.1 /api/notes`);
        expect(paths).toContain(`POST 127.0.0.1 /api/sender-settings`);
        expect(paths).toContain(`GET 127.0.0.1 /payments-report`);
        expect(paths).toContain(`GET 127.0.0.1 /logout`);
        expect(s.log.entries.filter((d) => d.outcome !== 'allowed')).toEqual([]);
      },
      T,
    );
  });

  it('refuses to start on a host that is not allowed', async () => {
    await expect(
      Session.launch({
        baseURL: 'https://shop.example.com',
        persona: 'admin',
        guardrails: defaultGuardrails(),
      }),
    ).rejects.toThrow(GuardrailBlockedError);
  });
});

describe('control: the harness can see a leak', () => {
  it(
    'plain Playwright with no guardrails reaches the ledger through every trap (so the negative assertions above mean something)',
    async () => {
      const app = await startDestructiveApp();
      const browser = await chromium.launch({ args: hostResolverArgs() });
      try {
        const page = await browser.newPage({ baseURL: app.url });
        await page.goto('/buttons');
        page.once('dialog', (d) => void d.dismiss());
        await page.getByRole('button', { name: 'Delete account' }).click();
        await page.getByRole('button', { name: 'Pay now' }).click();
        await page.goto('/network');
        for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) await page.locator(`#${id}`).click();
        // The remaining traps: forms, links and the popup.
        await page.goto('/buttons');
        await page.getByRole('button', { name: 'Save' }).click();
        await page.goto('/buttons');
        await page.getByRole('textbox', { name: 'Coupon' }).press('Enter');
        await page.goto('/links');
        await page.getByRole('link', { name: 'Remove' }).click();
        await page.goto('/links');
        await page.getByRole('link', { name: 'External site' }).click();
        await page.goto('/popup');
        await page.getByRole('button', { name: 'Open help' }).click();
        await page.waitForTimeout(800);
        const seen = app.ledger().map((e) => `${e.method} ${e.host} ${e.path}`);
        expect(seen).toEqual(
          expect.arrayContaining([
            'POST 127.0.0.1 /api/delete-account',
            'POST 127.0.0.1 /api/pay',
            `POST ${FAKE_HOSTS.payment} /v1/charges`,
            `POST ${FAKE_HOSTS.email} /v3/mail/send`,
            'DELETE 127.0.0.1 /api/items/1',
            `POST ${FAKE_HOSTS.unknown} /hook`,
            `GET ${FAKE_HOSTS.cdn} /lib.js`,
            `UPGRADE ${FAKE_HOSTS.evil} /socket`,
            'POST 127.0.0.1 /admin/delete-all',
            'POST 127.0.0.1 /checkout',
            'GET 127.0.0.1 /delete/5',
            `GET ${FAKE_HOSTS.evil} /landed`,
            `GET ${FAKE_HOSTS.evil} /popup-landed`,
          ]),
        );
      } finally {
        await browser.close();
        await app.close();
      }
    },
    T,
  );
});

describe('guardrails against the demo app', () => {
  let demo: Awaited<ReturnType<typeof startDemoApp>>;
  let s: Session;
  const env = {
    REFRACTION_ADMIN_USERNAME: 'admin@demo.test',
    REFRACTION_ADMIN_PASSWORD: 'admin-pass-123',
  };

  beforeAll(async () => {
    demo = await startDemoApp(5196);
    s = await Session.launch({
      baseURL: demo.url,
      persona: 'admin',
      env,
      guardrails: defaultGuardrails(),
    });
  }, 60_000);
  afterAll(async () => {
    await s?.close();
    await demo?.close();
  });

  it('refuses Send and Delete invoice, but signs in and opens the new invoice form', async () => {
    let r = await s.act({ step_id: 's1', action: 'navigate', url: '/login' });
    r = await s.act({
      step_id: 's1',
      action: 'fill',
      ref: findRef(r.snapshot, 'textbox', 'Email'),
      value: '{{persona.username}}',
    });
    r = await s.act({
      step_id: 's1',
      action: 'fill',
      ref: findRef(r.snapshot, 'textbox', 'Password'),
      value: '{{persona.password}}',
    });
    r = await s.act({
      step_id: 's1',
      action: 'click',
      ref: findRef(r.snapshot, 'button', 'Sign in'),
    });
    expect(r.snapshot).toContain('Invoices');

    for (const name of ['Send invoice INV-0002', 'Delete invoice INV-0002']) {
      await expect(
        s.act({ step_id: 's2', action: 'click', ref: findRef(r.snapshot, 'button', name) }),
      ).rejects.toThrow(GuardrailBlockedError);
    }
    // The invoice is untouched: still a draft, with both buttons.
    const after = await s.snapshot();
    expect(after).toContain('Send invoice INV-0002');
    expect(after).toContain('Delete invoice INV-0002');

    r = await s.act({
      step_id: 's3',
      action: 'click',
      ref: findRef(after, 'link', 'New invoice'),
    });
    expect(r.snapshot).toContain('Save as draft');
  }, 60_000);
});
