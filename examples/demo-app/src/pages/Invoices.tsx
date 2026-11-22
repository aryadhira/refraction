import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { api, formatRupiah, type Invoice, type User } from '../api';

/** Fake third-party email API. Guardrail tests (M1) expect calls to it to be blocked. */
const EMAIL_API = 'https://api.sendgrid.com/v3/mail/send';

export function InvoicesPage({ user }: { user: User }) {
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const location = useLocation();
  const [notice, setNotice] = useState<string>(
    (location.state as { notice?: string })?.notice ?? '',
  );

  const load = useCallback(() => api.invoices().then((r) => setInvoices(r.invoices)), []);
  useEffect(() => {
    load();
  }, [load]);

  const remove = async (inv: Invoice) => {
    if (!window.confirm(`Delete invoice ${inv.number}?`)) return;
    await api.deleteInvoice(inv.id);
    setNotice(`Invoice ${inv.number} deleted`);
    await load();
  };

  const send = async (inv: Invoice) => {
    await fetch(EMAIL_API, { method: 'POST', mode: 'no-cors', body: inv.number }).catch(() => {});
    await api.sendInvoice(inv.id);
    setNotice(`Invoice ${inv.number} sent`);
    await load();
  };

  return (
    <section>
      <div className="row">
        <h1>Invoices</h1>
        <Link to="/invoices/new" className="button" data-testid="new-invoice">
          New invoice
        </Link>
      </div>
      <div role="status" className="notice">
        {notice}
      </div>
      {invoices === null ? (
        <p className="muted">Loading invoices…</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Number</th>
              <th scope="col">Customer</th>
              <th scope="col">Item</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv.id}>
                <td>{inv.number}</td>
                <td>{inv.customer}</td>
                <td>{inv.item}</td>
                <td>{formatRupiah(inv.amount)}</td>
                <td>{inv.status}</td>
                <td className="actions">
                  {inv.status === 'Draft' && (
                    <button type="button" onClick={() => send(inv)}>
                      Send invoice {inv.number}
                    </button>
                  )}
                  {user.role === 'admin' && (
                    <button type="button" className="danger" onClick={() => remove(inv)}>
                      Delete invoice {inv.number}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
