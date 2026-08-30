import { defineConfig } from 'vitest/config';

// Phase 1 Step 6b — Edge Function tests (updateMyProfile / deactivateMyAccount).
// They hit the real local edge runtime + Postgres, so they auto-skip unless
// `npx supabase start` is up. Kept out of `npm test`. `npm run test:functions`.
export default defineConfig({
  test: {
    include: ['supabase/functions/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      SUPABASE_URL: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321',
      SUPABASE_ANON_KEY:
        process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
    },
  },
});
