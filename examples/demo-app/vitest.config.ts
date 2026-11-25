import { configDefaults, defineConfig } from 'vitest/config';

// Separate from vite.config.ts: unit tests need no dev server, and generated Playwright specs
// in .refraction-e2e/ must not be picked up as Vitest tests.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, '.refraction-e2e*/**', 'tests/refraction/**'],
  },
});
