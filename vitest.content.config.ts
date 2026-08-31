import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Phase 1 Step 11 — Posts + Comments (+ Likes, which live in the posts seam)
// provider tests. Pure contract/security checks always run; the integration
// blocks auto-skip unless the local Supabase stack is reachable. Kept out of
// `npm test`. `npm run test:content`.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/services/posts/**/*.test.ts', 'src/services/comments/**/*.test.ts'],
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
