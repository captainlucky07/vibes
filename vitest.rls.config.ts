import { defineConfig } from 'vitest/config';

// Dedicated config for the database RLS / security probe suite. These tests spin
// up an in-process Postgres (pglite), apply the full migration set + a test-only
// auth shim + fixtures, then exercise every policy as each role. They are slow
// and stateful, so they run serially and are kept out of the default `npm test`.
export default defineConfig({
  test: {
    include: ['supabase/tests/rls/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
  },
});
