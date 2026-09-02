/**
 * Phase 1 Step 22 — the 6 staging exporters (venues, events, artists, social,
 * content, engagement) + the shared `lib/export-base44.mjs` helper.
 *
 * Pure-helper tests always run. The "gate" tests spawn each exporter as a
 * subprocess (no Base44 creds / a production-ish env) and assert it refuses.
 * The "KEEP coverage" tests read the exporter source and its mapper lib and
 * assert the export whitelist covers every Base44 field the migrate step needs.
 *
 * Deterministic: no network, no Supabase, no Base44.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

import {
  parseArgs, pick, pickAll, summarize, assertNotProduction,
} from '../lib/export-base44.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SCRIPTS = fileURLToPath(new URL('..', import.meta.url));
const src = (rel) => readFileSync(`${SCRIPTS}/${rel}`, 'utf8');

/* ── pure helpers ──────────────────────────────────────────────────────── */

describe('parseArgs', () => {
  it('handles --flag, --flag value, --flag=value', () => {
    expect(parseArgs(['--out', 'x.json', '--dry-run', '--n=3'])).toEqual({
      out: 'x.json', 'dry-run': true, n: '3',
    });
  });
});

describe('pick / pickAll', () => {
  it('keeps only present whitelisted keys', () => {
    expect(pick({ a: 1, b: 2, c: undefined, d: 4 }, ['a', 'c', 'd', 'z'])).toEqual({ a: 1, d: 4 });
  });
  it('pickAll maps and tolerates non-arrays', () => {
    expect(pickAll([{ a: 1, x: 9 }, { a: 2 }], ['a'])).toEqual([{ a: 1 }, { a: 2 }]);
    expect(pickAll(null, ['a'])).toEqual([]);
  });
  it('never fabricates a missing key (no null padding)', () => {
    expect(pick({ id: '1' }, ['id', 'venue_id'])).toEqual({ id: '1' });
  });
});

describe('summarize', () => {
  it('counts rows and rows missing a required key (null / undefined / blank)', () => {
    const rows = [
      { id: 'a', venue_id: 'v1' },
      { id: 'b', venue_id: null },
      { id: 'c' },
      { id: 'd', venue_id: '  ' },
    ];
    expect(summarize('x', rows, ['venue_id'])).toEqual({
      name: 'x', count: 4, missing: { venue_id: 3 },
    });
  });
});

describe('assertNotProduction', () => {
  it('passes for local / staging / unset', () => {
    for (const t of [undefined, 'local', 'staging', 'LOCAL']) {
      expect(() => assertNotProduction(t ? { MIGRATION_TARGET: t } : {})).not.toThrow();
    }
  });
  it('exits(2) for MIGRATION_TARGET=production or MIGRATION_ALLOW_PRODUCTION', () => {
    const orig = process.exit;
    const calls = [];
    // @ts-expect-error test stub
    process.exit = (c) => { calls.push(c); throw new Error('exit'); };
    try {
      expect(() => assertNotProduction({ MIGRATION_TARGET: 'production' })).toThrow('exit');
      expect(() => assertNotProduction({ MIGRATION_ALLOW_PRODUCTION: '1' })).toThrow('exit');
    } finally {
      process.exit = orig;
    }
    expect(calls).toEqual([2, 2]);
  });
});

/* ── the 6 exporters exist and share the same skeleton ────────────────── */

const EXPORTERS = {
  'export-venues.mjs': { shape: 'array', entities: ['Venue'] },
  'export-events.mjs': { shape: 'array', entities: ['Event'] },
  'export-artists.mjs': { shape: 'object', entities: ['Artist', 'PromoterProfile', 'StaffProfile', 'EventArtist'] },
  'export-social.mjs': { shape: 'object', entities: ['Follow', 'Review'] },
  'export-content.mjs': { shape: 'object', entities: ['Post', 'Comment', 'Like'] },
  'export-engagement.mjs': { shape: 'object', entities: ['CheckIn', 'RewardTransaction'] },
};

describe('exporter skeleton', () => {
  for (const [file, spec] of Object.entries(EXPORTERS)) {
    it(`${file} uses the shared helper, guards production + creds, supports --dry-run`, () => {
      const s = src(file);
      expect(s).toMatch(/^#!\/usr\/bin\/env node/);
      expect(s).toContain("from './lib/export-base44.mjs'");
      expect(s).toContain('assertNotProduction()');
      expect(s).toContain('requireBase44Creds()');
      expect(s).toMatch(/--dry-run|'dry-run'/);
      expect(s, 'must not touch Supabase / config').not.toMatch(/loadConfig|adminClient|SUPABASE_SERVICE_ROLE_KEY|@supabase\/supabase-js/);
      for (const e of spec.entities) expect(s, `pulls ${e}`).toContain(`'${e}'`);
    });
  }

  it('array exporters write an array; object exporters write { key: [...] }', () => {
    expect(src('export-venues.mjs')).toMatch(/writeExport\(out, venues,/);
    expect(src('export-events.mjs')).toMatch(/writeExport\(out, events,/);
    for (const f of ['export-artists.mjs', 'export-social.mjs', 'export-content.mjs', 'export-engagement.mjs']) {
      expect(src(f)).toMatch(/const data = \{/);
      expect(src(f)).toMatch(/writeExport\(out, data,/);
    }
    expect(src('export-artists.mjs')).toMatch(/artists:.*promoters:.*staff:.*eventArtists:/s);
    expect(src('export-social.mjs')).toMatch(/follows:.*reviews:/s);
    expect(src('export-content.mjs')).toMatch(/posts:.*comments:.*likes:/s);
    expect(src('export-engagement.mjs')).toMatch(/checkIns:.*rewards:/s);
  });
});

/* ── KEEP coverage — the export whitelist must cover what the mapper reads ── */

/** All `'literal'` strings inside any `const NAME_KEEP = [ ... ]` / `const KEEP = [ ... ]`. */
function keepFields(exporterSrc) {
  const out = new Set();
  const re = /const\s+\w*KEEP\s*=\s*\[([\s\S]*?)\]/g;
  let m;
  while ((m = re.exec(exporterSrc))) {
    for (const lit of m[1].matchAll(/'([a-z0-9_]+)'/g)) out.add(lit[1]);
  }
  return out;
}

/** Base44 source fields the corresponding migrate mapper needs, per domain.
 *  Derived from lib/*.mjs; keep in sync if a mapper changes. Aliases the mapper
 *  reads as a Supabase column name (start_at, created_at) are excluded — the
 *  Base44 export carries the Base44 name (start_time, created_date). */
const REQUIRED = {
  'export-venues.mjs': {
    lib: 'lib/venues.mjs',
    fields: ['id', 'owner_id', 'name', 'type', 'city', 'address', 'lat', 'lng',
      'timezone', 'description', 'logo_url', 'cover_url', 'photos', 'music_genres',
      'hours', 'phone', 'email', 'social_links', 'vibe_score', 'follower_count',
      'verified', 'verification_type', 'featured', 'subscription_tier', 'created_date'],
  },
  'export-events.mjs': {
    lib: 'lib/events.mjs',
    fields: ['id', 'title', 'venue_id', 'promoter_id', 'start_time', 'end_time',
      'publication_status', 'status', 'music_genre', 'category', 'age_restriction',
      'capacity', 'hosts', 'contact_info', 'location_text', 'flyer_url', 'photos',
      'description', 'has_tickets', 'has_tables', 'ticket_info', 'table_info',
      'price_from', 'views', 'saves', 'shares', 'featured', 'created_date'],
  },
  'export-artists.mjs': {
    lib: 'lib/artists.mjs',
    fields: ['id', 'user_id', 'stage_name', 'real_name', 'bio', 'city', 'genres',
      'photo_url', 'cover_url', 'social_links', 'sample_links', 'verification_status',
      'verification_type', 'admin_feedback', 'account_status', 'follower_count',
      'organization_name', 'contact_email', 'contact_phone', 'website',
      'full_name', 'experience_years', 'specialties', 'venue_id', 'association_status',
      'approved_by', 'approved_at', 'event_id', 'artist_id', 'status', 'role',
      'requested_at', 'responded_at', 'created_by_id', 'requested_by', 'created_date'],
  },
  'export-social.mjs': {
    lib: 'lib/follows.mjs',
    fields: ['id', 'follower_id', 'target_type', 'target_id', 'user_id', 'venue_id',
      'rating', 'text', 'status', 'created_date'],
  },
  'export-content.mjs': {
    lib: 'lib/posts.mjs',
    fields: ['id', 'user_id', 'type', 'media_url', 'caption', 'venue_id', 'event_id',
      'artist_tags', 'author_name', 'author_avatar', 'user_name', 'user_avatar',
      'likes_count', 'comments_count', 'status', 'post_id', 'text', 'created_date'],
  },
  'export-engagement.mjs': {
    lib: 'lib/checkins.mjs',
    fields: ['id', 'user_id', 'venue_id', 'event_id', 'verified', 'method', 'lat',
      'lng', 'coins_awarded', 'user_name', 'venue_name', 'delta', 'reason',
      'ref_type', 'ref_id', 'balance_after', 'created_date'],
  },
};

describe('KEEP coverage', () => {
  for (const [file, { fields }] of Object.entries(REQUIRED)) {
    it(`${file} KEEP whitelist covers every required Base44 field`, () => {
      const keep = keepFields(src(file));
      // author_* / user_* are provider-write aliases the migrate step accepts
      // from EITHER name; the exporter carries the Base44 name.
      const alias = { author_name: 'user_name', author_avatar: 'user_avatar' };
      const missing = fields.filter((f) => !keep.has(f) && !keep.has(alias[f] ?? '__none__'));
      expect(missing, `${file} missing: ${missing.join(', ')}`).toEqual([]);
    });
  }
});

/* ── subprocess gate checks ───────────────────────────────────────────── */

function run(file, env) {
  try {
    const out = execFileSync(process.execPath, [`${SCRIPTS}/${file}`], {
      env: { ...process.env, BASE44_APP_ID: '', BASE44_ADMIN_TOKEN: '', ...env },
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000,
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('exporter refusal gates', () => {
  for (const file of Object.keys(EXPORTERS)) {
    it(`${file} exits 2 without Base44 creds`, () => {
      const r = run(file, {});
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/BASE44_APP_ID/);
    });
    it(`${file} exits 2 with MIGRATION_TARGET=production (before anything else)`, () => {
      const r = run(file, { MIGRATION_TARGET: 'production' });
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/Refusing to run/);
    });
  }
});
