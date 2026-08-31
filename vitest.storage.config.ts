import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Phase 1 Step 13 — Storage domain provider tests. Pure contract / security /
// path⇄URL translation checks always run; the integration block auto-skips
// unless the local Supabase stack (incl. the storage service) is reachable.
// Kept out of `npm test`. `npm run test:storage`.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/services/storage/**/*.test.ts'],
    setupFiles: ['./test/setup-window.mjs'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY:
        process.env.VITE_SUPABASE_ANON_KEY ||
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
    },
  },
});
