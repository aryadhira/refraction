import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  dts: false,
  // Internal workspace packages are bundled; npm dependencies stay external.
  deps: { alwaysBundle: [/^@refraction\//] },
});
