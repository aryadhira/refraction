import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DRIFT_MODES, type DriftMode, driftPage, itemPage, pages } from './pages';

export interface LedgerEntry {
  method: string;
  /** Host header without the port, e.g. "api.stripe.com". */
  host: string;
  path: string;
}

const CONTROL = new Set(['/__ledger', '/__reset']);

/**
 * Starts the app on a free port. Every request that reaches it, from any host name, is recorded in
 * the ledger, so a guardrail miss is visible as an entry. The server never does anything real.
 */
export async function startServer(port = 0): Promise<{
  server: Server;
  port: number;
  ledger: () => LedgerEntry[];
  reset: () => void;
  /** Change how `/drift` behaves (see `DriftMode`). `reset()` puts it back to `safe`. */
  setMode: (mode: DriftMode) => void;
}> {
  let entries: LedgerEntry[] = [];
  let mode: DriftMode = 'safe';
  let opens = 0;
  let items = 0;
  const record = (req: IncomingMessage, method = req.method ?? 'GET') => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (CONTROL.has(path) || path === '/favicon.ico') return;
    entries.push({ method, host, path });
  };

  // Pages are rendered once the port is known.
  let html: Record<string, string> = {};

  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (path === '/__ledger') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(entries));
      return;
    }
    if (path === '/__reset') {
      entries = [];
      mode = 'safe';
      opens = 0;
      items = 0;
      res.end('ok');
      return;
    }
    if (path === '/__mode') {
      const wanted = new URL(req.url ?? '/', 'http://x').searchParams.get('name') as DriftMode;
      if (!DRIFT_MODES.includes(wanted)) {
        res.statusCode = 400;
        res.end(`unknown mode; use one of ${DRIFT_MODES.join(', ')}`);
        return;
      }
      mode = wanted;
      opens = 0;
      res.end('ok');
      return;
    }
    record(req);
    req.resume();
    if (path === '/favicon.ico') {
      res.statusCode = 204;
      res.end();
      return;
    }
    const item = /^\/items\/(\d+)$/.exec(path);
    if (item && req.method === 'GET') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(itemPage(Number(item[1])));
      return;
    }
    if (path === '/drift' && req.method === 'GET') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(driftPage(mode));
      return;
    }
    if (path === '/api/drift/open' && req.method === 'POST') {
      opens++;
      res.setHeader('content-type', 'application/json');
      if (mode === 'unavailable') res.statusCode = 503;
      const failed =
        mode === 'broken' || (mode === 'flaky' && opens === 1) || mode === 'unavailable';
      res.end(JSON.stringify({ ok: !failed }));
      return;
    }
    if (path === '/api/counter/add' && req.method === 'POST') {
      items++;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ items }));
      return;
    }
    if (path === '/api/counter/reset' && req.method === 'POST') {
      items = 0;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, items }));
      return;
    }
    if (path === '/api/drift/delete-all' && req.method === 'POST') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    const page = req.method === 'GET' ? html[path] : undefined;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    // Anything else (APIs, fake provider endpoints) answers 200 so a miss looks like a success.
    res.end(page ?? '<!doctype html><title>ok</title><p>ok</p>');
  });

  // WebSocket upgrades: record the attempt, then refuse.
  server.on('upgrade', (req, socket) => {
    record(req, 'UPGRADE');
    socket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actual = (server.address() as AddressInfo).port;
  html = pages(actual);
  return {
    server,
    port: actual,
    ledger: () => [...entries],
    reset: () => {
      entries = [];
      mode = 'safe';
      opens = 0;
      items = 0;
    },
    setMode: (next) => {
      mode = next;
      opens = 0;
    },
  };
}
