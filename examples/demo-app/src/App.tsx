import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router';
import { api, type User } from './api';
import { InvoicesPage } from './pages/Invoices';
import { LoginPage } from './pages/Login';
import { NewInvoicePage } from './pages/NewInvoice';

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const navigate = useNavigate();

  useEffect(() => {
    api
      .me()
      .then((r) => setUser(r.user))
      .catch(() => setUser(null));
  }, []);

  if (user === undefined) return <p className="muted">Loading…</p>;

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage onLogin={setUser} />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const signOut = async () => {
    await api.logout();
    setUser(null);
    navigate('/login');
  };

  return (
    <>
      <header className="topbar">
        <Link to="/invoices" className="brand">
          Demo Invoices
        </Link>
        <nav aria-label="Main">
          <Link to="/invoices">Invoices</Link>
        </nav>
        <span className="who">
          {user.name} <span className="badge">{user.role}</span>
        </span>
        <button type="button" onClick={signOut}>
          Sign out
        </button>
      </header>
      <main>
        <Routes>
          <Route path="/invoices" element={<InvoicesPage user={user} />} />
          <Route path="/invoices/new" element={<NewInvoicePage />} />
          <Route path="*" element={<Navigate to="/invoices" replace />} />
        </Routes>
      </main>
    </>
  );
}
