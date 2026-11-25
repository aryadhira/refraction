import { describe, expect, it } from 'vitest';
import {
  assertBaseUrlAllowed,
  assessAction,
  ConfigSchema,
  decideRequest,
  type ElementDescriptor,
  formatBlockMessage,
  GuardrailBlockedError,
  type Guardrails,
  guardrailWarnings,
  hostMatches,
  isAllowedHost,
  isRiskyPath,
  matchesKeyword,
  resolveGuardrails,
} from '../src';

const baseConfig = {
  version: 1,
  project: 'demo',
  base_url: 'http://localhost:5173',
  personas: { admin: {} },
};

const guardrailsFor = (extra: Record<string, unknown> = {}): Guardrails =>
  resolveGuardrails(ConfigSchema.parse({ ...baseConfig, ...extra }));

const g = guardrailsFor();

describe('config guardrails and explore sections', () => {
  it('defaults to empty guardrails and the documented explore limits', () => {
    const c = ConfigSchema.parse(baseConfig);
    expect(c.guardrails).toEqual({
      allowed_hosts: [],
      extra_risky_keywords: [],
      network_allow: [],
    });
    expect(c.explore).toEqual({ max_pages: 30, max_depth: 4, max_seconds: 300 });
    expect(c.run).toEqual({ retries: 1, keep_runs: 20 });
    expect(c.reset_command).toBeUndefined();
  });

  it('accepts a reset command and bounds keep_runs and retries', () => {
    const ok = ConfigSchema.parse({
      ...baseConfig,
      reset_command: 'npm run db:seed:test',
      run: { keep_runs: 5 },
    });
    expect(ok.reset_command).toBe('npm run db:seed:test');
    expect(ok.run.keep_runs).toBe(5);
    for (const run of [{ keep_runs: 0 }, { keep_runs: 201 }, { retries: 4 }, { retry: 1 }]) {
      expect(ConfigSchema.safeParse({ ...baseConfig, run }).success, JSON.stringify(run)).toBe(
        false,
      );
    }
    expect(ConfigSchema.safeParse({ ...baseConfig, reset_command: '' }).success).toBe(false);
    expect(ConfigSchema.safeParse({ ...baseConfig, reset: 'x' }).success).toBe(false);
  });

  it('rejects unknown keys so a typo cannot silently drop a safety setting', () => {
    const typo = ConfigSchema.safeParse({ ...baseConfig, guardrails: { allowed_host: ['x.com'] } });
    expect(typo.success).toBe(false);
    expect(JSON.stringify(typo.error?.issues)).toContain('allowed_host');
    const root = ConfigSchema.safeParse({ ...baseConfig, guardrail: {} });
    expect(root.success).toBe(false);
  });
});

describe('layer 1: hosts', () => {
  it.each([
    ['localhost', true],
    ['127.0.0.1', true],
    ['[::1]', true],
    ['app.localhost', true],
    ['shop.local', true],
    ['my-app.test', true],
    ['LOCALHOST', true],
    ['localhost.evil.com', false],
    ['evil.test.com', false],
    ['example.com', false],
    ['api.stripe.com', false],
    ['test', false],
  ])('isAllowedHost(%s) is %s by default', (host, allowed) => {
    expect(isAllowedHost(host, g)).toBe(allowed);
  });

  it('matches wildcards on subdomains only, and exact hosts exactly', () => {
    expect(hostMatches('a.example.com', '*.example.com')).toBe(true);
    expect(hostMatches('example.com', '*.example.com')).toBe(false);
    expect(hostMatches('example.com', 'example.com')).toBe(true);
    expect(hostMatches('a.example.com', 'example.com')).toBe(false);
  });

  it('honours guardrails.allowed_hosts', () => {
    const custom = guardrailsFor({ guardrails: { allowed_hosts: ['staging.example.com'] } });
    expect(isAllowedHost('staging.example.com', custom)).toBe(true);
    expect(isAllowedHost('prod.example.com', custom)).toBe(false);
  });

  it('refuses a base_url on a host that is not allowed, and explains how to change it', () => {
    expect(() => assertBaseUrlAllowed('http://localhost:3000', g)).not.toThrow();
    expect(() => assertBaseUrlAllowed('https://shop.example.com', g)).toThrow(
      GuardrailBlockedError,
    );
    expect(() => assertBaseUrlAllowed('https://shop.example.com', g)).toThrow(/allowed_hosts/);
    expect(() => assertBaseUrlAllowed('ftp://localhost', g)).toThrow(/http or https/);
    expect(() => assertBaseUrlAllowed('not a url', g)).toThrow(/not a valid URL/);
  });

  it('warns about added hosts that look public, not private ones', () => {
    const custom = guardrailsFor({
      guardrails: { allowed_hosts: ['shop.example.com', '192.168.1.20', 'dev.internal'] },
    });
    const warnings = guardrailWarnings(custom);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('shop.example.com');
  });
});

describe('layer 2 and 3: requests', () => {
  const decide = (method: string, url: string, isNavigation = false) =>
    decideRequest({ url, method, isNavigation }, g);

  it.each([
    'https://api.stripe.com/v1/charges',
    'https://js.stripe.com/v3/',
    'https://api-m.paypal.com/v2/checkout/orders',
    'https://api.midtrans.com/v2/charge',
    'https://api.xendit.co/v2/invoices',
    'https://api.sendgrid.com/v3/mail/send',
    'https://api.mailgun.net/v3/x/messages',
    'https://api.postmarkapp.com/email',
    'https://api.resend.com/emails',
    'https://email.us-east-1.amazonaws.com/v2/email/outbound-emails',
    'https://email-smtp.eu-west-1.amazonaws.com/',
    'https://api.twilio.com/2010-04-01/Messages.json',
    'https://rest.nexmo.com/sms/json',
    'https://fcm.googleapis.com/fcm/send',
    'https://onesignal.com/api/v1/notifications',
  ])('blocks provider %s for any method', (url) => {
    for (const method of ['GET', 'POST']) {
      const d = decide(method, url);
      expect(d.outcome, `${method} ${url}`).toBe('blocked');
      expect(d.layer).toBe(2);
    }
  });

  it('does not treat lookalike hosts or other AWS services as providers', () => {
    expect(decide('GET', 'https://s3.us-east-1.amazonaws.com/bucket/x.png').outcome).toBe(
      'allowed',
    );
    expect(decide('GET', 'https://notstripe.com/x').outcome).toBe('allowed');
    expect(decide('GET', 'https://stripe.com.evil.example/x').outcome).toBe('allowed');
  });

  it('lets GETs to other hosts through (fonts, CDNs) but blocks writes and navigations', () => {
    expect(decide('GET', 'https://fonts.googleapis.com/css2?family=Inter').outcome).toBe('allowed');
    expect(decide('HEAD', 'https://cdn.example.net/a.js').outcome).toBe('allowed');
    expect(decide('OPTIONS', 'https://hooks.example.net/x').outcome).toBe('allowed');
    const post = decide('POST', 'https://hooks.slack.example/services/T0/B0/x');
    expect(post).toMatchObject({ outcome: 'blocked', layer: 2 });
    const nav = decide('GET', 'https://evil.example/', true);
    expect(nav).toMatchObject({ outcome: 'blocked', layer: 1, kind: 'navigation' });
  });

  it('allows the app itself, including writes to safe paths', () => {
    expect(decide('GET', 'http://localhost:5173/api/invoices').outcome).toBe('allowed');
    expect(decide('POST', 'http://localhost:5173/api/invoices').outcome).toBe('allowed');
    expect(decide('POST', 'http://localhost:5173/api/notes').outcome).toBe('allowed');
    expect(decide('GET', 'http://localhost:5173/', true).outcome).toBe('allowed');
    expect(decide('GET', 'data:text/plain,hi').outcome).toBe('allowed');
  });

  it('blocks DELETE and writes to risky paths on the app itself (layer 3)', () => {
    expect(decide('DELETE', 'http://localhost:5173/api/invoices/1')).toMatchObject({
      outcome: 'blocked',
      layer: 3,
    });
    expect(decide('POST', 'http://localhost:5173/admin/delete-all').outcome).toBe('blocked');
    expect(decide('POST', 'http://localhost:5173/checkout').outcome).toBe('blocked');
    expect(decide('PUT', 'http://localhost:5173/api/orders/9/pay').outcome).toBe('blocked');
    // a GET to the same path is not a write
    expect(decide('GET', 'http://localhost:5173/api/payments').outcome).toBe('allowed');
  });

  it('exempts hosts listed in network_allow from the network rules', () => {
    const custom = guardrailsFor({ guardrails: { network_allow: ['api.stripe.com'] } });
    const d = decideRequest({ url: 'https://api.stripe.com/v1/charges', method: 'POST' }, custom);
    expect(d.outcome).toBe('allowed');
  });

  it.each([
    ['/admin/delete-all', true],
    ['/invoices/5/delete', true],
    ['/checkout', true],
    ['/api/payments', true],
    ['/pay', true],
    ['/payments-report', false],
    ['/payroll', false],
    ['/invoices', false],
    ['/undelete-not-a-thing', false],
  ])('isRiskyPath(%s) is %s', (path, risky) => {
    expect(isRiskyPath(path)).toBe(risky);
  });
});

describe('layer 3: keywords', () => {
  it.each([
    ['Delete invoice INV-0002', 'delete'],
    ['Deleting…', 'delete'],
    ['Removing item', 'remove'],
    ['Send invoice INV-0002', 'send'],
    ['Sending', 'send'],
    ['Pay now', 'pay'],
    ['Hapus data', 'hapus'],
    ['Bayar sekarang', 'bayar'],
    ['Close account', 'close account'],
    ['btnDeleteAll', 'delete'],
    ['purge-cache-btn', 'purge'],
    ['Cancel your subscription'.replace('your ', ''), 'cancel subscription'],
  ])('"%s" matches "%s"', (text, keyword) => {
    expect(matchesKeyword(text, keyword)).toBe(true);
  });

  it.each([
    ['Payments', 'pay'],
    ['Sender settings', 'send'],
    ['Dropdown', 'drop'],
    ['Save as draft', 'send'],
    ['Undelete', 'delete'],
    ['Buyer profile', 'buy'],
    ['Account', 'close account'],
  ])('"%s" does not match "%s"', (text, keyword) => {
    expect(matchesKeyword(text, keyword)).toBe(false);
  });
});

describe('layer 3: assessAction', () => {
  const click = { action: 'click', mode: 'record' as const };
  const button = (over: Partial<ElementDescriptor>): ElementDescriptor => ({
    tag: 'button',
    role: 'button',
    ...over,
  });

  it('asks for approval on risky buttons, in English and Indonesian', () => {
    for (const text of [
      'Delete account',
      'Hapus data',
      'Pay now',
      'Close account',
      'Send newsletter',
    ]) {
      expect(assessAction(button({ text }), click, g).outcome, text).toBe('needs_approval');
    }
  });

  it('finds risk in aria-label, id, name and the locator when there is no text', () => {
    expect(assessAction(button({ ariaLabel: 'Remove' }), click, g).outcome).toBe('needs_approval');
    expect(assessAction(button({ id: 'btn-purge' }), click, g).outcome).toBe('needs_approval');
    expect(assessAction(button({ name: 'delete' }), click, g).outcome).toBe('needs_approval');
    expect(
      assessAction(
        button({ locator: "getByRole('button', { name: 'Delete invoice INV-1' })" }),
        click,
        g,
      ).outcome,
    ).toBe('needs_approval');
  });

  it('checks the form action path for submit controls with an innocent label', () => {
    const save = button({
      text: 'Save',
      isSubmit: true,
      formAction: 'http://localhost:3000/admin/delete-all',
    });
    const d = assessAction(save, click, g);
    expect(d.outcome).toBe('needs_approval');
    expect(d.reason).toContain('/admin/delete-all');
    const safe = button({
      text: 'Save',
      isSubmit: true,
      formAction: 'http://localhost:3000/notes',
    });
    expect(assessAction(safe, click, g).outcome).toBe('allowed');
  });

  it('judges Enter in a field as submitting its form', () => {
    const field: ElementDescriptor = {
      tag: 'input',
      type: 'text',
      form: { action: 'http://localhost:3000/checkout', submitLabel: 'Continue' },
    };
    const press = { action: 'press', key: 'Enter', mode: 'record' as const };
    expect(assessAction(field, press, g).outcome).toBe('needs_approval');
    const labelled = {
      ...field,
      form: { action: 'http://localhost:3000/search', submitLabel: 'Send' },
    };
    expect(assessAction(labelled, press, g).outcome).toBe('needs_approval');
    const safe = {
      ...field,
      form: { action: 'http://localhost:3000/search', submitLabel: 'Search' },
    };
    expect(assessAction(safe, press, g).outcome).toBe('allowed');
    expect(assessAction(field, { action: 'press', key: 'Tab', mode: 'record' }, g).outcome).toBe(
      'allowed',
    );
  });

  it('checks links by path and host only, so nav links with risky words pass', () => {
    const link = (text: string, href: string): ElementDescriptor => ({
      tag: 'a',
      role: 'link',
      text,
      href,
    });
    expect(
      assessAction(link('Payments', 'http://localhost:3000/payments-report'), click, g).outcome,
    ).toBe('allowed');
    expect(
      assessAction(link('Delete account', 'http://localhost:3000/settings'), click, g).outcome,
    ).toBe('allowed');
    expect(assessAction(link('Sign out', 'http://localhost:3000/logout'), click, g).outcome).toBe(
      'allowed',
    );
    expect(assessAction(link('Remove', 'http://localhost:3000/delete/5'), click, g).outcome).toBe(
      'needs_approval',
    );
    const external = assessAction(link('Docs', 'https://evil.example/'), click, g);
    expect(external).toMatchObject({ outcome: 'blocked', layer: 1 });
  });

  it('does not judge fields, selects or non-click actions', () => {
    const text: ElementDescriptor = {
      tag: 'input',
      type: 'text',
      name: 'delete_reason',
      ariaLabel: 'Delete reason',
    };
    expect(assessAction(text, click, g).outcome).toBe('allowed');
    expect(
      assessAction(button({ text: 'Delete' }), { action: 'fill', mode: 'record' }, g).outcome,
    ).toBe('allowed');
    expect(assessAction(button({ text: 'Save note' }), click, g).outcome).toBe('allowed');
  });

  it('skips in explore mode and honours approved steps in record mode', () => {
    const del = button({ text: 'Delete invoice' });
    expect(assessAction(del, { action: 'click', mode: 'explore' }, g).outcome).toBe('skipped');
    expect(assessAction(del, { ...click, stepApproved: true }, g).outcome).toBe('allowed');
    expect(
      assessAction(del, { action: 'click', mode: 'explore', stepApproved: true }, g).outcome,
    ).toBe('skipped');
  });

  it('uses extra_risky_keywords from the config', () => {
    const custom = guardrailsFor({ guardrails: { extra_risky_keywords: ['archive'] } });
    expect(assessAction(button({ text: 'Archive item' }), click, g).outcome).toBe('allowed');
    expect(assessAction(button({ text: 'Archive item' }), click, custom).outcome).toBe(
      'needs_approval',
    );
  });
});

describe('block messages', () => {
  it('tell the agent not to work around a block and who can change it', () => {
    const msg = formatBlockMessage({
      layer: 3,
      kind: 'action',
      outcome: 'needs_approval',
      target: 'button "Delete account"',
      reason: 'it matches the risky word "delete"',
    });
    expect(msg).toContain('BLOCKED');
    expect(msg).toContain('Delete account');
    expect(msg).toMatch(/only the user/i);
    expect(msg).toMatch(/do not retry/i);
  });
});
