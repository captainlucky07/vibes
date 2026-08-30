/**
 * Env loading + the STAGING SAFETY GATE for the user-migration tooling.
 *
 * Server-only. This file (and everything under scripts/migration/) is NEVER
 * bundled into the browser app — it is a Node CLI. Secrets come from the process
 * environment, never from a committed file and never from a VITE_ variable.
 */
import { readFileSync } from 'node:fs';

/** Values that are allowed to be a real write target. */
const SAFE_TARGETS = new Set(['local', 'staging']);

function envFile(path) {
  const out = {};
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    /* optional */
  }
  return out;
}

/**
 * Resolve config from `process.env` (+ an optional `--env-file` for local use).
 * Throws with a precise message on anything unsafe.
 *
 * @param {{ envFile?: string, apply?: boolean }} opts
 */
export function loadConfig({ envFile: file, apply = false } = {}) {
  const fromFile = file ? envFile(file) : {};
  const get = (k) => process.env[k] ?? fromFile[k];

  const target = (get('MIGRATION_TARGET') ?? '').toLowerCase();
  const supabaseUrl = get('SUPABASE_URL') ?? get('VITE_SUPABASE_URL');
  const serviceRoleKey = get('SUPABASE_SERVICE_ROLE_KEY');

  const errors = [];

  if (!SAFE_TARGETS.has(target)) {
    errors.push(
      `MIGRATION_TARGET must be one of ${[...SAFE_TARGETS].join(' | ')} ` +
        `(got ${JSON.stringify(target || '<unset>')}). ` +
        `Production migration is intentionally NOT runnable from this tool in Phase 1 Step 5.`,
    );
  }
  if (apply && !supabaseUrl) errors.push('SUPABASE_URL (or VITE_SUPABASE_URL) is required to apply.');
  if (apply && !serviceRoleKey) {
    errors.push('SUPABASE_SERVICE_ROLE_KEY is required to apply (server-only — never a VITE_ var).');
  }
  // Guard against a service key leaking through a client-exposed name.
  for (const k of Object.keys({ ...process.env, ...fromFile })) {
    if (k.startsWith('VITE_') && /SERVICE_ROLE|SERVICE_KEY|JWT_SECRET|DB_URL|DATABASE_URL/i.test(k)) {
      errors.push(`Refusing to run: ${k} looks like a server secret exposed under a VITE_ prefix.`);
    }
  }
  if (serviceRoleKey && !apply) {
    // fine — needed for reconcile-only reads too; just don't require it for pure dry-run
  }

  if (errors.length) {
    const e = new Error('Migration config rejected:\n  - ' + errors.join('\n  - '));
    e.configErrors = errors;
    throw e;
  }

  return {
    target,
    supabaseUrl,
    serviceRoleKey,
    // Optional — only used by the export step.
    base44: {
      appId: get('BASE44_APP_ID'),
      adminToken: get('BASE44_ADMIN_TOKEN'),
      appBaseUrl: get('BASE44_APP_BASE_URL'),
    },
  };
}
