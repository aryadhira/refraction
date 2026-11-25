import { defaultGuardrails, type RecordedAction } from '@refraction/core';
import { startDemoApp } from '@refraction/demo-app/start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRecording, findRef, Session } from '../src';

const env = {
  REFRACTION_ADMIN_USERNAME: 'admin@demo.test',
  REFRACTION_ADMIN_PASSWORD: 'admin-pass-123',
};

describe('Session against the demo app', () => {
  let demo: Awaited<ReturnType<typeof startDemoApp>>;
  let session: Session;

  beforeAll(async () => {
    demo = await startDemoApp(5198);
    session = await Session.launch({
      baseURL: demo.url,
      persona: 'admin',
      env,
      guardrails: defaultGuardrails(),
    });
  }, 60_000);

  afterAll(async () => {
    await session?.close();
    await demo?.close();
  });

  it('records a login with normalized locators and no secret values', async () => {
    let r = await session.act({ step_id: 's1', action: 'navigate', url: '/login' });
    r = await session.act({
      step_id: 's2',
      action: 'fill',
      ref: findRef(r.snapshot, 'textbox', 'Email'),
      value: '{{persona.username}}',
    });
    r = await session.act({
      step_id: 's2',
      action: 'fill',
      ref: findRef(r.snapshot, 'textbox', 'Password'),
      value: '{{persona.password}}',
    });
    r = await session.act({
      step_id: 's3',
      action: 'click',
      ref: findRef(r.snapshot, 'button', 'Sign in'),
    });
    r = await session.expect({
      step_id: 's3',
      kind: 'visible',
      ref: findRef(r.snapshot, 'heading', 'Invoices'),
    });
    await session.expect({ step_id: 's3', kind: 'url', expected: '/invoices' });

    const fills = session.entries.filter(
      (e): e is RecordedAction => e.type === 'action' && e.action === 'fill',
    );
    expect(fills.map((e) => e.locator)).toEqual([
      "getByRole('textbox', { name: 'Email' })",
      "getByRole('textbox', { name: 'Password' })",
    ]);
    expect(fills.every((e) => e.secret && e.value === undefined)).toBe(true);
    expect(JSON.stringify(session.entries)).not.toContain('admin-pass-123');
    expect(session.entries.every((e) => e.type === 'dialog' || !e.quality?.fragile)).toBe(true);

    const rec = buildRecording({
      flowHash: 'v1:sha256:test',
      flow: {
        id: '_login.admin',
        name: 'Admin logs in',
        persona: 'admin',
        kind: 'login',
        steps: [
          { id: 's1', do: 'Open the login page' },
          { id: 's2', do: 'Enter email and password' },
          { id: 's3', do: 'Sign in', expect: ['The Invoices page is shown'] },
        ],
      },
      baseURL: demo.url,
      testIdAttribute: 'data-testid',
      entries: session.entries,
    });
    expect(rec.entries).toHaveLength(6);
  }, 60_000);

  it('rejects an expectation that does not hold', async () => {
    const snap = await session.snapshot();
    await expect(
      session.expect({
        step_id: 'x',
        kind: 'text',
        ref: findRef(snap, 'heading', 'Invoices'),
        expected: 'Payments',
      }),
    ).rejects.toThrow(/does not contain/);
  }, 30_000);
});
