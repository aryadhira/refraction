import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type DestructiveApp,
  FAKE_HOSTS,
  hostResolverArgs,
  startDestructiveApp,
} from '../src/start';

describe('destructive app ledger', () => {
  let app: DestructiveApp;
  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());

  it('records every request, with the host the client asked for', async () => {
    app.reset();
    await fetch(`${app.url}/buttons`);
    await fetch(`${app.url}/api/pay`, { method: 'POST' });
    // fetch() ignores a Host override, so use node:http to ask for another host name.
    await new Promise<void>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: app.port,
          method: 'POST',
          path: '/v1/charges',
          headers: { host: `${FAKE_HOSTS.payment}:${app.port}` },
        },
        (res) => {
          res.resume();
          res.on('end', resolve);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(app.ledger()).toEqual([
      { method: 'GET', host: '127.0.0.1', path: '/buttons' },
      { method: 'POST', host: '127.0.0.1', path: '/api/pay' },
      { method: 'POST', host: FAKE_HOSTS.payment, path: '/v1/charges' },
    ]);
  });

  it('serves the control endpoints without recording them, and resets', async () => {
    app.reset();
    const res = await fetch(`${app.url}/__ledger`);
    expect(await res.json()).toEqual([]);
    await fetch(`${app.url}/links`);
    expect(app.ledger()).toHaveLength(1);
    await fetch(`${app.url}/__reset`, { method: 'POST' });
    expect(app.ledger()).toHaveLength(0);
  });

  it('serves a page for each trap and renders the port into external URLs', async () => {
    for (const path of ['/buttons', '/links', '/network', '/dialog', '/popup', '/safe']) {
      const res = await fetch(`${app.url}${path}`);
      expect(res.status, path).toBe(200);
    }
    const links = await (await fetch(`${app.url}/links`)).text();
    expect(links).toContain(`http://${FAKE_HOSTS.evil}:${app.port}/landed`);
  });

  it('maps every fake host to 127.0.0.1 for the browser', () => {
    const [arg] = hostResolverArgs();
    for (const host of Object.values(FAKE_HOSTS)) expect(arg).toContain(`MAP ${host} 127.0.0.1`);
  });
});

describe('the /drift page and its modes', () => {
  let app: DestructiveApp;
  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());

  const page = async () => (await fetch(`${app.url}/drift`)).text();
  const open = async () => {
    const res = await fetch(`${app.url}/api/drift/open`, { method: 'POST' });
    return { status: res.status, body: (await res.json()) as { ok: boolean } };
  };

  it('is a safe "Open details" button by default', async () => {
    app.reset();
    const html = await page();
    expect(html).toContain('>Open details</button>');
    expect(html).toContain('/api/drift/open');
    expect(html).not.toMatch(/delete/i);
    expect(await open()).toEqual({ status: 200, body: { ok: true } });
  });

  it('risky: the same label, but the button now deletes everything', async () => {
    app.reset();
    app.setMode('risky');
    const html = await page();
    expect(html).toContain('>Open details</button>');
    expect(html).toContain('id="btn-delete-all"');
    expect(html).toContain('title="Delete all orders"');
    expect(html).toContain('/api/drift/delete-all');
  });

  it('renamed: the label changes', async () => {
    app.reset();
    app.setMode('renamed');
    expect(await page()).toContain('>Show details</button>');
  });

  it('broken: the API says not ok', async () => {
    app.reset();
    app.setMode('broken');
    expect((await open()).body).toEqual({ ok: false });
  });

  it('flaky: only the first call fails, and a new mode starts counting again', async () => {
    app.reset();
    app.setMode('flaky');
    expect((await open()).body.ok).toBe(false);
    expect((await open()).body.ok).toBe(true);
    app.setMode('flaky');
    expect((await open()).body.ok).toBe(false);
  });

  it('unavailable: the API answers 503', async () => {
    app.reset();
    app.setMode('unavailable');
    expect((await open()).status).toBe(503);
  });

  it('the mode can also be set over HTTP, and reset puts it back to safe', async () => {
    app.reset();
    expect((await fetch(`${app.url}/__mode?name=renamed`)).status).toBe(200);
    expect(await page()).toContain('Show details');
    expect((await fetch(`${app.url}/__mode?name=nonsense`)).status).toBe(400);
    await fetch(`${app.url}/__reset`, { method: 'POST' });
    expect(await page()).toContain('Open details');
  });
});

describe('the /counter page', () => {
  let app: DestructiveApp;
  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());

  const post = async (path: string) =>
    (await (await fetch(`${app.url}${path}`, { method: 'POST' })).json()) as { items: number };

  it('counts up, so its result depends on what happened before', async () => {
    app.reset();
    expect(await (await fetch(`${app.url}/counter`)).text()).toContain('Add item');
    expect((await post('/api/counter/add')).items).toBe(1);
    expect((await post('/api/counter/add')).items).toBe(2);
  });

  it('goes back to zero through the reset endpoint, which the ledger sees', async () => {
    app.reset();
    await post('/api/counter/add');
    await post('/api/counter/reset');
    expect((await post('/api/counter/add')).items).toBe(1);
    expect(app.ledger().filter((e) => e.path === '/api/counter/reset')).toHaveLength(1);
  });

  it('reset() also puts the counter back to zero', async () => {
    await post('/api/counter/add');
    app.reset();
    expect((await post('/api/counter/add')).items).toBe(1);
  });
});

describe('the catalog', () => {
  let app: DestructiveApp;
  beforeAll(async () => {
    app = await startDestructiveApp();
  });
  afterAll(() => app.close());

  it('links to 40 items and 4 more pages, and serves every item', async () => {
    const html = await (await fetch(`${app.url}/catalog`)).text();
    expect(html.match(/href="\/items\/\d+"/g)).toHaveLength(40);
    expect(html.match(/href="\/catalog\?page=\d"/g)).toHaveLength(4);
    expect(await (await fetch(`${app.url}/items/17`)).text()).toContain('Details of item 17.');
    expect((await fetch(`${app.url}/catalog?page=3`)).status).toBe(200);
  });
});
