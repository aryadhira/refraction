import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, formatRupiah } from '../api';

export function NewInvoicePage() {
  const [customers, setCustomers] = useState<string[]>([]);
  const [customer, setCustomer] = useState('');
  const [item, setItem] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    api.customers().then((r) => setCustomers(r.customers));
  }, []);

  const total = Math.max(Number(amount) || 0, 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.createInvoice({ customer, item, amount: total });
      navigate('/invoices', { state: { notice: 'Invoice saved' } });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <section className="narrow">
      <h1>New invoice</h1>
      <form onSubmit={submit} className="stack">
        <label>
          Customer
          <select value={customer} onChange={(e) => setCustomer(e.target.value)} required>
            <option value="">Choose a customer</option>
            {customers.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Item
          <input value={item} onChange={(e) => setItem(e.target.value)} required />
        </label>
        <label>
          Amount
          <input
            type="number"
            min="1"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </label>
        <output data-testid="invoice-total" aria-live="polite">
          Total: {formatRupiah(total)}
        </output>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit">Save as draft</button>
      </form>
    </section>
  );
}
