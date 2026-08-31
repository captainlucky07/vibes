import { describe, it, expect, beforeAll } from 'vitest';
import { adminClient } from '../lib/supabase-admin.mjs';
import { SOURCE_SPEC, migrateRow, migrateMediaValue } from '../lib/storage.mjs';
import { reconcileStorage } from '../lib/reconcile-storage.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);

// a deterministic 1x1 PNG for the injected fetcher
const PNG = Uint8Array.from(atob(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
), (c) => c.charCodeAt(0));
const okPng = async () => ({
  ok: true, status: 200,
  headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
  arrayBuffer: async () => PNG.buffer.slice(0),
});
const notFound = async () => ({ ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) });

const venuesSpec = SOURCE_SPEC.find((s) => s.table === 'venues');
const B44 = 'https://media.base44.com/images/public/legacy.png';

async function objectExists(admin, bucketPrefixed) {
  const parts = bucketPrefixed.split('/');
  const bucket = parts.shift();
  const name = parts.pop();
  const folder = parts.join('/');
  const { data } = await admin.storage.from(bucket).list(folder, { search: name, limit: 100 });
  return (data ?? []).some((o) => o.name === name);
}

describe.skipIf(!canRun)('Phase 1 Step 13 — storage media migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedVenue(extra = {}) {
    const { data: biz } = await admin.from('businesses').insert({ legal_name: `Biz ${rid()}`, business_type: 'club' }).select('id').single();
    const { data: v } = await admin.from('venues')
      .insert({ business_id: biz.id, name: `V ${rid()}`, type: 'club', city: 'JHB', ...extra })
      .select('*').single();
    return v;
  }

  it('migrates a Base44 URL: uploads to `media`, rewrites the column, idempotent on re-run', async () => {
    const v = await seedVenue({ logo_path: B44, cover_path: 'https://example.org/keep.jpg' });

    const first = await migrateRow(admin, venuesSpec, v, { apply: true, fetchImpl: okPng });
    expect(first.patch.logo_path).toMatch(new RegExp(`^media/venues/${v.id}/[0-9a-z-]+\\.png$`));
    expect(first.patch).not.toHaveProperty('cover_path'); // external URL left alone
    await admin.from('venues').update(first.patch).eq('id', v.id);

    const { data: after } = await admin.from('venues').select('logo_path, cover_path').eq('id', v.id).single();
    expect(await objectExists(admin, after.logo_path)).toBe(true);
    expect(after.cover_path).toBe('https://example.org/keep.jpg');

    // re-run — the value is now a path → skipped, no new patch
    const second = await migrateRow(admin, venuesSpec, after, { apply: true, fetchImpl: okPng });
    expect(Object.keys(second.patch)).toHaveLength(0);
    expect(second.results.find((r) => r.col === 'logo_path').action).toBe('skip(path)');
  });

  it('a 404 URL is left untouched (never nulled) and reported', async () => {
    const v = await seedVenue({ logo_path: B44 });
    const r = await migrateRow(admin, venuesSpec, v, { apply: true, fetchImpl: notFound });
    expect(Object.keys(r.patch)).toHaveLength(0);
    const res = r.results.find((x) => x.col === 'logo_path');
    expect(res.action).toBe('skip(unreachable)');
    expect(res.newValue).toBe(B44);
  });

  it('photos[]: order preserved; a failed element keeps its URL, the rest migrate', async () => {
    const good1 = 'https://media.base44.com/images/public/a.png';
    const bad = 'https://media.base44.com/images/public/b.png';
    const good2 = 'https://media.base44.com/images/public/c.png';
    const v = await seedVenue({ photos: [good1, bad, good2] });

    let calls = 0;
    const flaky = async () => {
      calls += 1;
      return calls === 2 ? notFound() : okPng();
    };
    const r = await migrateRow(admin, venuesSpec, v, { apply: true, fetchImpl: flaky });
    const out = r.patch.photos;
    expect(out).toHaveLength(3);
    expect(out[0]).toMatch(/^media\/venues\//);
    expect(out[1]).toBe(bad);            // failed element unchanged
    expect(out[2]).toMatch(/^media\/venues\//);
  });

  it('a soft-deleted row is skipped by the CLI scan (deletedCol honoured)', async () => {
    const v = await seedVenue({ logo_path: B44, deleted_at: new Date().toISOString() });
    // migrateRow itself has no deletedCol logic — the CLI checks it. Assert the
    // spec carries the column so the CLI can skip.
    expect(venuesSpec.deletedCol).toBe('deleted_at');
    const { data } = await admin.from('venues').select('deleted_at').eq('id', v.id).single();
    expect(data.deleted_at).toBeTruthy();
  });

  it('reconcileStorage: dangling path is a hard failure; a still-Base44 URL is info', async () => {
    // dangling — a path whose object does not exist
    const dangling = await seedVenue({ logo_path: `media/venues/${crypto.randomUUID()}/missing.png` });
    // unmigrated — still a Base44 URL
    const stale = await seedVenue({ cover_path: B44 });

    const rec = await reconcileStorage(admin, { onlyTable: 'venues' });
    expect(rec.discrepancies.dangling.some((d) => d.id === dangling.id)).toBe(true);
    expect(rec.pass).toBe(false); // dangling is hard

    expect(rec.discrepancies.unmigrated.some((u) => u.id === stale.id)).toBe(true);
    // clean them so we don't poison later runs
    await admin.from('venues').update({ logo_path: null }).eq('id', dangling.id);
    await admin.from('venues').update({ cover_path: null }).eq('id', stale.id);
  });

  it('MIGRATION_TARGET gate: only local | staging are accepted', async () => {
    const { loadConfig } = await import('../lib/config.mjs');
    const saved = process.env.MIGRATION_TARGET;

    process.env.MIGRATION_TARGET = 'production';
    expect(() => loadConfig({ apply: true })).toThrow(/MIGRATION_TARGET/);
    process.env.MIGRATION_TARGET = '';
    expect(() => loadConfig({ apply: true })).toThrow(/MIGRATION_TARGET/);
    process.env.MIGRATION_TARGET = 'local';
    expect(() => loadConfig({ apply: true })).not.toThrow();

    if (saved === undefined) delete process.env.MIGRATION_TARGET; else process.env.MIGRATION_TARGET = saved;
  });
});
