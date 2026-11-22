import devServer from '@hono/vite-dev-server';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export const DEMO_PORT = Number(process.env.DEMO_PORT ?? 5173);

export default defineConfig({
  plugins: [
    react(),
    // Hono serves /api/*; everything else is the Vite SPA.
    devServer({ entry: 'server/app.ts', exclude: [/^\/(?!api\/).*/] }),
  ],
  server: { port: DEMO_PORT, strictPort: true },
});
