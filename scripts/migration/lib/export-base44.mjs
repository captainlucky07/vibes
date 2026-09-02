/**
 * Shared plumbing for the Base44 EXPORT scripts (`scripts/migration/export-*.mjs`).
 *
 * An exporter's only job: read a Base44 entity via an admin session and write a
 * faithful JSON record that the matching `migrate-*.mjs --file` step consumes.
 * It never touches Supabase, never resolves a foreign key, never transforms a
 * value — the migrate step owns all of that (FK resolution, id preservation,
 * enum mapping, idempotency, reconciliation). So an exporter has no
 * `MIGRATION_TARGET` of its own; the output can only ever be applied to `local`
 * or `staging` via the migrate step, whose `lib/config.mjs` gate has no
 * production path.
 *
 * As defence-in-depth this module still refuses to run in a "production
 * migration" shell (`assertNotProduction`) even though it could not reach a
 * production database anyway.
 *
 * PURE helpers (`parseArgs`, `pick`, `pickAll`, `summarize`) are unit-tested in
 * `scripts/migration/__tests__/exporters.test.mjs`. The network helpers
 * (`requireBase44Creds`, `base44Client`, `pullAll`) only run with real Base44
 * credentials.
 *
 * The existing exporters (users, bookings, business-applications, promotions,
 * subscriptions, verification) predate this module and inline the same logic;
 * they are intentionally left untouched.
 */
import { writeFileSync } from 'node:fs';

/** Minimal `--flag` / `--flag value` / `--flag=value` parser (matches the other CLIs). */
export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const m = argv[i].match(/^--([^=]+)(?:=(.*))?$/);
    if (!m) continue;
    if (m[2] !== undefined) { out[m[1]] = m[2]; continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[m[1]] = next; i += 1; }
    else out[m[1]] = true;
  }
  return out;
}

/**
 * Refuse to run in a production-migration context. An exporter cannot reach a
 * production DB, but this keeps the whole toolchain consistent: nothing under
 * `scripts/migration/` executes when someone has a production run in mind.
 */
export function assertNotProduction(env = process.env) {
  const target = String(env.MIGRATION_TARGET ?? '').toLowerCase();
  if (target === 'production' || env.MIGRATION_ALLOW_PRODUCTION) {
    console.error(
      'Refusing to run: this is an export tool for the local / staging migration only. ' +
        'There is no production migration path (scripts/migration/lib/config.mjs). ' +
        'Unset MIGRATION_TARGET / MIGRATION_ALLOW_PRODUCTION.',
    );
    process.exit(2);
  }
}

/** Read + validate the Base44 admin credentials from the env. Exits 2 if absent. */
export function requireBase44Creds(env = process.env) {
  const appId = env.BASE44_APP_ID;
  const token = env.BASE44_ADMIN_TOKEN;
  if (!appId || !token) {
    console.error(
      'Set BASE44_APP_ID and BASE44_ADMIN_TOKEN (a Base44 admin session token) to export.\n' +
        'These are read-only credentials for the export and are never written to disk.',
    );
    process.exit(2);
  }
  return {
    appId,
    token,
    functionsVersion: env.BASE44_FUNCTIONS_VERSION,
    appBaseUrl: env.BASE44_APP_BASE_URL,
  };
}

/** Construct the read-only Base44 SDK client (identical config to every exporter). */
export async function base44Client({ appId, token, functionsVersion, appBaseUrl }) {
  const { createClient } = await import('@base44/sdk');
  return createClient({
    appId,
    token,
    functionsVersion,
    serverUrl: '',
    requiresAuth: false,
    appBaseUrl,
  });
}

/**
 * Pull every row of a Base44 entity, paginating defensively (Base44 caps the
 * page size). Deterministic order via `order` (default `-created_date`).
 */
export async function pullAll(base44, entity, order = '-created_date', pageSize = 1000) {
  const rows = [];
  let cursor = 0;
  for (;;) {
    const batch = await base44.entities[entity].list(order, pageSize, cursor);
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < pageSize) break;
    cursor += batch.length;
  }
  return rows;
}

/** Copy only the whitelisted keys that are actually present. Pure. */
export function pick(row, keep) {
  const o = {};
  for (const k of keep) if (row?.[k] !== undefined) o[k] = row[k];
  return o;
}

/** `pick` over an array. Pure. */
export function pickAll(rows, keep) {
  return (Array.isArray(rows) ? rows : []).map((r) => pick(r, keep));
}

/**
 * Lightweight per-entity summary — the only "reconciliation" an exporter can
 * produce without a Supabase connection: row count + how many rows are missing
 * a field the migrate step treats as required (a foreign key or a NOT NULL).
 * The migrate step's `--file` dry-run does the authoritative FK resolution.
 *
 * @param {string} name
 * @param {object[]} rows          the picked rows
 * @param {string[]} requiredKeys  keys whose absence the migrate step will skip on
 * @returns {{ name, count, missing: Record<string, number> }}
 */
export function summarize(name, rows, requiredKeys = []) {
  const list = Array.isArray(rows) ? rows : [];
  const missing = {};
  for (const k of requiredKeys) {
    missing[k] = list.filter(
      (r) => r?.[k] === undefined || r[k] === null
        || (typeof r[k] === 'string' && r[k].trim() === ''),
    ).length;
  }
  return { name, count: list.length, missing };
}

/** Print a summary block to stdout. */
export function printSummary(summaries) {
  console.log('── Export summary ────────────────────────────────────────');
  for (const s of summaries) {
    console.log(`  ${s.name.padEnd(16)} : ${s.count} rows`);
    for (const [k, n] of Object.entries(s.missing)) {
      if (n > 0) console.log(`    ! ${n} missing '${k}' (the migrate step will skip / null these)`);
    }
  }
}

/**
 * Write the export file (unless `--dry-run`) and print the summary.
 *
 * @param {string} out
 * @param {unknown} data      the exact JSON structure the migrate step consumes
 * @param {{ dryRun?: boolean, summaries?: object[] }} opts
 */
export function writeExport(out, data, { dryRun = false, summaries = [] } = {}) {
  if (summaries.length) printSummary(summaries);
  if (dryRun) {
    console.log(`\n(dry-run — pass without --dry-run to write ${out}. Nothing was written.)`);
    return;
  }
  writeFileSync(out, JSON.stringify(data, null, 2));
  const total = summaries.reduce((n, s) => n + s.count, 0);
  console.log(`\nExported ${total} Base44 row(s) → ${out}`);
}
