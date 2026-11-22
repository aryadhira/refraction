export type Role = 'admin' | 'member';
export interface User {
  email: string;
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

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    credentials: 'same-origin',
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export const api = {
  me: () => request<{ user: User }>('/api/me'),
  login: (email: string, password: string) =>
    request<{ user: User }>('/api/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: () => request('/api/logout', { method: 'POST' }),
  customers: () => request<{ customers: string[] }>('/api/customers'),
  invoices: () => request<{ invoices: Invoice[] }>('/api/invoices'),
  createInvoice: (data: { customer: string; item: string; amount: number }) =>
    request<{ invoice: Invoice }>('/api/invoices', { method: 'POST', body: JSON.stringify(data) }),
  deleteInvoice: (id: string) => request(`/api/invoices/${id}`, { method: 'DELETE' }),
  sendInvoice: (id: string) => request(`/api/invoices/${id}/send`, { method: 'POST' }),
};

/** Formats an amount like "Rp 1.000.000". */
export function formatRupiah(amount: number): string {
  return `Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(amount)}`;
}
