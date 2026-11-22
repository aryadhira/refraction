import { beforeEach, describe, expect, it } from 'vitest';
import { app, resetData } from '../server/app';

async function login(email: string, password: string) {
  const res = await app.request('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { res, cookie };
}

describe('demo app API', () => {
  beforeEach(() => resetData());

  it('rejects bad credentials', async () => {
    const { res } = await login('admin@demo.test', 'wrong');
    expect(res.status).toBe(401);
  });

  it('lets an admin create and delete an invoice', async () => {
    const { cookie } = await login('admin@demo.test', 'admin-pass-123');
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    const created = await app.request('/api/invoices', {
      method: 'POST',
      headers,
      body: JSON.stringify({ customer: 'Acme Corp', item: 'Consulting', amount: 1000000 }),
    });
    expect(created.status).toBe(201);
    const { invoice } = await created.json();
    expect(invoice).toMatchObject({ number: 'INV-0003', status: 'Draft' });
    const del = await app.request(`/api/invoices/${invoice.id}`, { method: 'DELETE', headers });
    expect(del.status).toBe(200);
  });

  it('forbids members from deleting', async () => {
    const { cookie } = await login('member@demo.test', 'member-pass-123');
    const res = await app.request('/api/invoices/1', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(403);
  });

  it('reset restores the seed', async () => {
    const { cookie } = await login('admin@demo.test', 'admin-pass-123');
    await app.request('/api/invoices/1', { method: 'DELETE', headers: { Cookie: cookie } });
    resetData();
    const res = await app.request('/api/invoices', { headers: { Cookie: cookie } });
    expect((await res.json()).invoices).toHaveLength(2);
  });
});
