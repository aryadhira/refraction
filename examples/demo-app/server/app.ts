import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

export type Role = 'admin' | 'member';

interface User {
  email: string;
  password: string;
  name: string;
  role: Role;
}

export interface Invoice {
  id: string;
  number: string;
  customer: string;
  item: string;
  amount: number;
  status: 'Draft' | 'Sent';
}

/** Seeded personas. Their credentials are also in .env.example as REFRACTION_* vars. */
export const USERS: readonly User[] = [
  { email: 'admin@demo.test', password: 'admin-pass-123', name: 'Ada Admin', role: 'admin' },
  { email: 'member@demo.test', password: 'member-pass-123', name: 'Max Member', role: 'member' },
];

export const CUSTOMERS = ['Acme Corp', 'Globex', 'Initech'] as const;

const seedInvoices = (): Invoice[] => [
  {
    id: '1',
    number: 'INV-0001',
    customer: 'Globex',
    item: 'Support plan',
    amount: 2500000,
    status: 'Sent',
  },
  {
    id: '2',
    number: 'INV-0002',
    customer: 'Initech',
    item: 'Onboarding',
    amount: 750000,
    status: 'Draft',
  },
];

const state = {
  invoices: seedInvoices(),
  nextId: 3,
  sessions: new Map<string, string>(), // token -> email
};

/** Reset data to the seed. Sessions survive so saved login states stay valid. */
export function resetData(): void {
  state.invoices = seedInvoices();
  state.nextId = 3;
}

const COOKIE = 'demo_session';

function currentUser(token: string | undefined): User | undefined {
  const email = token ? state.sessions.get(token) : undefined;
  return USERS.find((u) => u.email === email);
}

const publicUser = (u: User) => ({ email: u.email, name: u.name, role: u.role });

export const app = new Hono();

app.post('/api/login', async (c) => {
  type LoginBody = { email?: string; password?: string };
  const body = await c.req.json<LoginBody>().catch((): LoginBody => ({}));
  const user = USERS.find(
    (u) => u.email === body.email?.trim().toLowerCase() && u.password === body.password,
  );
  if (!user) return c.json({ error: 'Invalid email or password' }, 401);
  const token = crypto.randomUUID();
  state.sessions.set(token, user.email);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/' });
  return c.json({ user: publicUser(user) });
});

app.post('/api/logout', (c) => {
  const token = getCookie(c, COOKIE);
  if (token) state.sessions.delete(token);
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
});

app.post('/api/__reset', (c) => {
  resetData();
  return c.json({ ok: true });
});

app.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/login' || c.req.path === '/api/__reset') return next();
  const user = currentUser(getCookie(c, COOKIE));
  if (!user) return c.json({ error: 'Not signed in' }, 401);
  c.set('user' as never, user as never);
  return next();
});

const userOf = (c: { get: (k: never) => unknown }) => c.get('user' as never) as User;

app.get('/api/me', (c) => c.json({ user: publicUser(userOf(c)) }));

app.get('/api/customers', (c) => c.json({ customers: CUSTOMERS }));

app.get('/api/invoices', (c) => c.json({ invoices: state.invoices }));

app.post('/api/invoices', async (c) => {
  const body = await c.req
    .json<{ customer?: string; item?: string; amount?: number }>()
    .catch(() => ({}) as { customer?: string; item?: string; amount?: number });
  const amount = Number(body.amount);
  if (
    !CUSTOMERS.includes(body.customer as (typeof CUSTOMERS)[number]) ||
    !body.item?.trim() ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    return c.json({ error: 'Customer, item and a positive amount are required' }, 400);
  }
  const id = String(state.nextId++);
  const invoice: Invoice = {
    id,
    number: `INV-${id.padStart(4, '0')}`,
    customer: body.customer as string,
    item: body.item.trim(),
    amount,
    status: 'Draft',
  };
  state.invoices.push(invoice);
  return c.json({ invoice }, 201);
});

app.delete('/api/invoices/:id', (c) => {
  if (userOf(c).role !== 'admin') return c.json({ error: 'Only admins can delete invoices' }, 403);
  const before = state.invoices.length;
  state.invoices = state.invoices.filter((i) => i.id !== c.req.param('id'));
  if (state.invoices.length === before) return c.json({ error: 'Not found' }, 404);
  return c.json({ ok: true });
});

app.post('/api/invoices/:id/send', (c) => {
  const invoice = state.invoices.find((i) => i.id === c.req.param('id'));
  if (!invoice) return c.json({ error: 'Not found' }, 404);
  invoice.status = 'Sent';
  return c.json({ invoice });
});

export default app;
