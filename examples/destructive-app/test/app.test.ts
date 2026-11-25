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
