import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';

export const DEMO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Start the demo app (Vite + Hono) programmatically, e.g. from test setup. */
export async function startDemoApp(
  port = 5173,
): Promise<{ url: string; close: () => Promise<void> }> {
  process.env.DEMO_PORT = String(port);
  const server: ViteDevServer = await createServer({
    root: DEMO_ROOT,
    configFile: `${DEMO_ROOT}/vite.config.ts`,
    logLevel: 'warn',
    server: { port, strictPort: true },
  });
  await server.listen();
  return { url: `http://localhost:${port}`, close: () => server.close() };
}
