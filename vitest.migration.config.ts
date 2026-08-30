import { defineConfig } from 'vitest/config';

// Phase 1 Step 5 user-migration tooling tests. Pure mapping tests always run;
// the integration test auto-skips unless the local Supabase stack is up.
// `npm run test:migration`.
export default defineConfig({
  test: {
    include: ['scripts/migration/__tests__/**/*.test.mjs'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      SUPABASE_URL: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321',
    },
  },
});
