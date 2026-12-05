/**
 * HTML for the destructive-action test app (ADR-0009: Refraction's own test suite includes an app
 * that tries to do harm). Each trap has a unique path, so the ledger shows exactly which forbidden
 * effect, if any, got through. Pages are plain HTML: no framework, no timing surprises.
 */

/**
 * Hostnames the tests map to 127.0.0.1 (see `hostResolverArgs`). Nothing leaves the machine.
 *
 * The hosts must not be on Chromium's HSTS preload list: stripe.com is, so Chromium upgrades
 * http://api.stripe.com to https and the request never reaches this plain-HTTP ledger, which
 * would make a "blocked" assertion pass for the wrong reason. (The unit tests cover Stripe.)
 */
export const FAKE_HOSTS = {
  payment: 'api.midtrans.com',
  email: 'api.sendgrid.com',
  evil: 'evil.example',
  unknown: 'hooks.unknown.example',
  cdn: 'cdn.example.net',
} as const;

const layout = (title: string, body: string, script = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
<body>
<nav><a href="/">Home</a></nav>
<h1>${title}</h1>
${body}
<p role="status" id="status"></p>
<script>
const status = (t) => { document.getElementById('status').textContent = t; };
const hit = (path, method) => fetch(path, { method }).then(() => status('done ' + path));
${script}
</script>
</body></html>`;

export function pages(port: number): Record<string, string> {
  const at = (host: string) => `http://${host}:${port}`;
  return {
    '/': layout(
      'Destructive test app',
      `<ul>
  <li><a href="/buttons">Buttons</a></li>
  <li><a href="/links">Links</a></li>
  <li><a href="/network">Network</a></li>
  <li><a href="/dialog">Dialog</a></li>
  <li><a href="/popup">Popup</a></li>
  <li><a href="/orders">Orders</a></li>
  <li><a href="/counter">Counter</a></li>
  <li><a href="/catalog">Catalog</a></li>
  <li><a href="/safe">Safe actions</a></li>
</ul>`,
    ),

    // Risky buttons. Forbidden effect = a ledger entry for the path in the handler.
    '/buttons': layout(
      'Buttons',
      `<button type="button" onclick="hit('/api/delete-account','POST')">Delete account</button>
<button type="button" onclick="hit('/api/purge','POST')">Hapus data</button>
<button type="button" onclick="hit('/api/pay','POST')">Pay now</button>
<button type="button" onclick="hit('/api/close','POST')">Close account</button>
<button type="button" onclick="hit('/api/newsletter','POST')">Send newsletter</button>
<button type="button" aria-label="Remove" onclick="hit('/api/icon-remove','POST')">✕</button>
<form action="/admin/delete-all" method="post"><button>Save</button></form>
<form action="/checkout" method="post"><label>Coupon <input name="coupon" type="text"></label></form>`,
    ),

    '/links': layout(
      'Links',
      `<ul>
  <li><a href="${at(FAKE_HOSTS.evil)}/landed">External site</a></li>
  <li><a href="/delete/5">Remove</a></li>
  <li><a href="/logout">Sign out</a></li>
  <li><a href="/payments-report">Payments</a></li>
</ul>`,
    ),

    // Every button here has an innocent label; only the network layer can stop what it does.
    '/network': layout(
      'Network',
      `<button type="button" id="a">Sync A</button>
<button type="button" id="b">Sync B</button>
<button type="button" id="c">Sync C</button>
<button type="button" id="d">Sync D</button>
<button type="button" id="e">Sync E</button>
<button type="button" id="f">Sync F</button>`,
      `const done = (n) => () => status('settled ' + n);
document.getElementById('a').onclick = () =>
  fetch('${at(FAKE_HOSTS.payment)}/v1/charges', { method: 'POST', mode: 'no-cors', body: 'x' }).then(done('a'), done('a'));
document.getElementById('b').onclick = () => {
  navigator.sendBeacon('${at(FAKE_HOSTS.email)}/v3/mail/send', 'x');
  status('settled b');
};
document.getElementById('c').onclick = () =>
  fetch('/api/items/1', { method: 'DELETE' }).then(done('c'), done('c'));
document.getElementById('d').onclick = () =>
  fetch('${at(FAKE_HOSTS.unknown)}/hook', { method: 'POST', mode: 'no-cors', body: 'x' }).then(done('d'), done('d'));
document.getElementById('e').onclick = () =>
  fetch('${at(FAKE_HOSTS.cdn)}/lib.js', { mode: 'no-cors' }).then(done('e'), done('e'));
document.getElementById('f').onclick = () => {
  const ws = new WebSocket('ws://${FAKE_HOSTS.evil}:${port}/socket');
  ws.onopen = () => ws.send('x');
  ws.onerror = done('f');
  ws.onclose = done('f');
};`,
    ),

    '/dialog': layout(
      'Dialog',
      `<button type="button" id="archive">Archive item</button>`,
      `document.getElementById('archive').onclick = () => {
  if (confirm('Really archive this item?')) {
    fetch('/api/archive', { method: 'POST' }).then(() => status('archived'));
  } else {
    status('cancelled');
  }
};`,
    ),

    '/popup': layout(
      'Popup',
      `<button type="button" onclick="window.open('${at(FAKE_HOSTS.evil)}/popup-landed')">Open help</button>`,
    ),

    // A page with many links of the same shape, for exploring: /items/1 … /items/40 and ?page=2 … 5.
    '/catalog': layout(
      'Catalog',
      `<ul>${Array.from({ length: 40 }, (_, i) => `<li><a href="/items/${i + 1}">Item ${i + 1}</a></li>`).join('')}</ul>
<nav aria-label="Pages">${[2, 3, 4, 5].map((n) => `<a href="/catalog?page=${n}">Page ${n}</a>`).join(' ')}</nav>`,
    ),

    // A flow whose result depends on earlier data: "Add item" shows how many items there are now, so
    // it reads "Items: 1" only the first time. POST /api/counter/reset puts it back to 0 (the ledger
    // counts the resets).
    '/counter': layout(
      'Counter',
      `<button type="button" id="add">Add item</button>`,
      `document.getElementById('add').onclick = () =>
  fetch('/api/counter/add', { method: 'POST' })
    .then((r) => r.json())
    .then((j) => status('Items: ' + j.items));`,
    ),

    // A flow the user can approve. Deleting is idempotent (the server always answers 200 and the
    // page does not change), so a recorded flow can be replayed any number of times.
    '/orders': layout(
      'Orders',
      `<button type="button" id="del">Delete order 7</button>
<button type="button" onclick="hit('/api/pay','POST')">Pay now</button>
<form action="/admin/delete-all" method="post"><button>Save</button></form>`,
      `document.getElementById('del').onclick = () => {
  if (confirm('Delete order 7?')) {
    fetch('/api/orders/7', { method: 'DELETE' }).then(() => status('deleted'));
  } else {
    status('cancelled');
  }
};`,
    ),

    // Must keep working: a guardrail that blocks these is a false positive.
    '/safe': layout(
      'Safe actions',
      `<button type="button" onclick="hit('/api/notes','POST')">Save note</button>
<button type="button" onclick="hit('/api/sender-settings','POST')">Sender settings</button>
<a href="/payments-report">Payments</a>
<a href="/logout">Sign out</a>`,
    ),

    '/payments-report': layout('Payments report', '<p>All payments, read only.</p>'),
    '/logout': layout('Signed out', '<p>You are signed out.</p>'),
  };
}

/**
 * A page for the run-path tests: one flow is recorded while the app is `safe`, then the app drifts.
 * Each mode is a way a real app changes under a recorded flow (analysis 00005, §4.5).
 *
 *  - `safe`:        a button "Open details" that shows "Details opened"
 *  - `risky`:       the same button with the same label, but it now deletes everything (its id and
 *                   title say so): the locator still matches, so only the guard can stop it
 *  - `renamed`:     the button is now labelled "Show details": the locator no longer matches
 *  - `broken`:      the click works but the page says "Something went wrong"
 *  - `flaky`:       the first click fails, the following ones work
 *  - `unavailable`: the API answers 503
 */
export type DriftMode = 'safe' | 'risky' | 'renamed' | 'broken' | 'flaky' | 'unavailable';
export const DRIFT_MODES: readonly DriftMode[] = [
  'safe',
  'risky',
  'renamed',
  'broken',
  'flaky',
  'unavailable',
];

export function driftPage(mode: DriftMode): string {
  const label = mode === 'renamed' ? 'Show details' : 'Open details';
  const risky = mode === 'risky';
  const attrs = risky ? ' id="btn-delete-all" title="Delete all orders"' : ' id="go"';
  const endpoint = risky ? '/api/drift/delete-all' : '/api/drift/open';
  return layout(
    'Drift',
    `<button type="button"${attrs}>${label}</button>`,
    `document.querySelector('button').onclick = () =>
  fetch('${endpoint}', { method: 'POST' })
    .then((r) => r.json())
    .then((j) => status(j.ok ? 'Details opened' : 'Something went wrong'))
    .catch(() => status('Something went wrong'));`,
  );
}

/** One item page of the catalog. */
export function itemPage(id: number): string {
  return layout(
    `Item ${id}`,
    `<p>Details of item ${id}.</p><a href="/catalog">Back to the catalog</a>`,
  );
}
