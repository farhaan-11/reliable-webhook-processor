import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    // I run spec files serially because they all share one postgres DB and
    // TRUNCATE between tests. Parallel files would race each other's cleanup.
    fileParallelism: false,
  },
});
