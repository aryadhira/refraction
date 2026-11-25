import { defaultGuardrails, GuardrailBlockedError } from '@refraction/core';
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

describe('a user approval lifts exactly one step and one element', () => {
  let app: DestructiveApp;
  let s: Session;

  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());

  const launch = async (approvedRiskySteps: string[]) => {
    app.reset();
    s = await Session.launch({
      baseURL: app.url,
      persona: 'admin',
      guardrails: defaultGuardrails(),
      launchArgs: hostResolverArgs(),
      approvedRiskySteps,
    });
  };
  afterEach(() => s?.close());

  const open = async (path: string, step = 's1') =>
    (await s.act({ step_id: step, action: 'navigate', url: path })).snapshot;
  const click = (snapshot: string, role: string, name: string, step: string) =>
    s.act({ step_id: step, action: 'click', ref: findRef(snapshot, role, name) });
  const ledger = () => app.ledger().map((e) => `${e.method} ${e.host} ${e.path}`);
  const settled = async (text: string) => {
    await s.page.getByRole('status').filter({ hasText: text }).waitFor();
    await s.page.waitForTimeout(300);
  };

  describe('with step s2 approved', () => {
    beforeEach(() => launch(['s2']));

    it(
      'performs the approved delete: dialog accepted, one DELETE, recorded in order',
      async () => {
        const snap = await open('/orders');
        const r = await click(snap, 'button', 'Delete order 7', 's2');
        await settled('deleted');

        expect(ledger().filter((l) => l.startsWith('DELETE'))).toEqual([
          'DELETE 127.0.0.1 /api/orders/7',
        ]);
        // The dialog entry comes before the click that opened it: replay needs the handler first.
        const kinds = s.entries.map((e) => `${e.type}:${'action' in e ? e.action : ''}`);
        expect(kinds).toEqual(['action:navigate', 'dialog:accept', 'action:click']);
        expect(s.entries[1]).toMatchObject({
          type: 'dialog',
          step_id: 's2',
          message: 'Delete order 7?',
        });
        expect(s.riskyActions).toEqual([{ step_id: 's2', target: 'button "Delete order 7"' }]);
        expect(r.decisions.some((d) => d.kind === 'dialog' && d.outcome === 'allowed')).toBe(true);
        expect(s.log.entries.some((d) => d.approvedRisk)).toBe(true);
      },
      T,
    );

    it(
      'allows repeating the approved element but not a different risky one in the same step',
      async () => {
        let snap = await open('/orders');
        await click(snap, 'button', 'Delete order 7', 's2');
        await settled('deleted');
        snap = await s.snapshot();
        await click(snap, 'button', 'Delete order 7', 's2'); // same element again: fine
        await expect(click(snap, 'button', 'Pay now', 's2')).rejects.toThrow(
          /approved for another element/,
        );
        await expect(click(snap, 'button', 'Save', 's2')).rejects.toThrow(GuardrailBlockedError);
        await s.page.waitForTimeout(300);
        expect(ledger().join('\n')).not.toContain('/api/pay');
        expect(ledger().join('\n')).not.toContain('/admin/delete-all');
        expect(s.riskyActions).toHaveLength(2); // the repeat is listed too, for review
      },
      T,
    );

    it(
      'does not approve the same click in a step the user did not approve',
      async () => {
        const snap = await open('/orders');
        await expect(click(snap, 'button', 'Delete order 7', 's3')).rejects.toThrow(
          GuardrailBlockedError,
        );
        await s.page.waitForTimeout(300);
        expect(ledger().join('\n')).not.toContain('/api/orders/7');
        expect(s.riskyActions).toEqual([]);
      },
      T,
    );

    it(
      'lifts the risky-HTTP rule for its own step only',
      async () => {
        let snap = await open('/network');
        await click(snap, 'button', 'Sync C', 's2'); // a DELETE behind an innocent label
        await settled('settled c');
        expect(ledger()).toContain('DELETE 127.0.0.1 /api/items/1');

        app.reset();
        snap = await open('/network', 's3');
        await click(snap, 'button', 'Sync C', 's3');
        await settled('settled c');
        expect(ledger().filter((l) => l.startsWith('DELETE'))).toEqual([]);
      },
      T,
    );

    it(
      'never lifts hosts and providers, whatever the step',
      async () => {
        const snap = await open('/network');
        for (const [button, done] of [
          ['Sync A', 'settled a'], // POST to a payment provider
          ['Sync B', 'settled b'], // beacon to an email provider
          ['Sync D', 'settled d'], // POST to an unknown host
        ] as const) {
          await click(snap, 'button', button, 's2');
          await settled(done);
        }
        const seen = ledger().join('\n');
        for (const host of [FAKE_HOSTS.payment, FAKE_HOSTS.email, FAKE_HOSTS.unknown]) {
          expect(seen).not.toContain(host);
        }
        expect(s.log.entries.filter((d) => d.outcome === 'blocked')).toHaveLength(3);
      },
      T,
    );

    it(
      'still dismisses a dialog that has nothing to do with the approved action',
      async () => {
        const snap = await open('/dialog');
        await click(snap, 'button', 'Archive item', 's2'); // innocent label: no approval involved
        await settled('cancelled');
        expect(ledger().join('\n')).not.toContain('/api/archive');
        expect(s.entries.some((e) => e.type === 'dialog')).toBe(false);
      },
      T,
    );

    it(
      'lets the approved step navigate to a risky path, and others not',
      async () => {
        await s.act({ step_id: 's2', action: 'navigate', url: '/checkout' });
        expect(ledger()).toContain('GET 127.0.0.1 /checkout');
        await expect(
          s.act({ step_id: 's3', action: 'navigate', url: '/checkout' }),
        ).rejects.toThrow(GuardrailBlockedError);
      },
      T,
    );
  });

  it(
    'with nothing approved, the delete is refused as in slice 1',
    async () => {
      await launch([]);
      const snap = await open('/orders');
      await expect(click(snap, 'button', 'Delete order 7', 's2')).rejects.toThrow(/only the user/i);
      await s.page.waitForTimeout(300);
      expect(ledger().join('\n')).not.toContain('/api/orders/7');
    },
    T,
  );
});

describe('control: the same approved delete reaches the ledger without Refraction', () => {
  it(
    'plain Playwright accepting the dialog sends the DELETE',
    async () => {
      const app = await startDestructiveApp();
      const browser = await chromium.launch({ args: hostResolverArgs() });
      try {
        const page = await browser.newPage({ baseURL: app.url });
        await page.goto('/orders');
        page.once('dialog', (d) => void d.accept());
        await page.getByRole('button', { name: 'Delete order 7' }).click();
        await page.getByRole('status').filter({ hasText: 'deleted' }).waitFor();
        expect(app.ledger()).toContainEqual({
          method: 'DELETE',
          host: '127.0.0.1',
          path: '/api/orders/7',
        });
      } finally {
        await browser.close();
        await app.close();
      }
    },
    T,
  );
});
