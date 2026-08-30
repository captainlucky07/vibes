import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Supabase Auth (GoTrue) tests. Pure sanitisation/shape tests always run; the
// integration block auto-skips unless the local Supabase stack is reachable
// (`npx supabase start`). Kept out of `npm test` because it needs the stack and
// a live network to 127.0.0.1:54321.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/services/auth/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      // Local `supabase start` defaults. The anon key is deterministic for the
      // demo JWT secret and is safe to commit (RLS is the gate). Override via a
      // real .env for a linked staging project.
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY:
        process.env.VITE_SUPABASE_ANON_KEY ||
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
    },
  },
});
