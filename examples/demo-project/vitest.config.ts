import { defineConfig } from 'vitest/config';

// This folder is a user-style project. Its tests/refraction/*.spec.ts files are generated
// Playwright specs (they appear after the manual demo), not Vitest tests.
export default defineConfig({
  test: { include: [] },
});
