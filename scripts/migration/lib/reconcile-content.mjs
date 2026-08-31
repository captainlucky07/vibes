/**
 * Phase 1 Step 11 — POSTS + COMMENTS + LIKES reconciliation. READ-ONLY.
 *
 * Compares the Base44 export against live Supabase and returns a structured
 * report. Never writes, never "fixes". Timestamps compared by instant.
 * `skipped` rows (unresolved FK / dedup) are reported but do NOT fail
 * reconciliation — a row that WAS created must match exactly.
 */
import { mapPostRow, POST_COLUMNS, instantEq, loadPostIds } from './posts.mjs';
import { mapCommentRow, COMMENT_COLUMNS } from './comments.mjs';
import { mapLikeRow, newestFirst as likesNewestFirst } from './likes.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { loadVenueIds } from './events.mjs';
import { loadEventIds } from './artists.mjs';

async function reconcilePosts(admin, list, ctx) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapPostRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('posts').select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const relationshipMismatches = [];
  const createdAtMismatches = [];
  const missingParent = [];
  const missingRows = [];
  let matched = 0;

  for (const plan of plans) {
    const authorId = ctx.authIdIndex.get(String(plan.authorLegacyId).toLowerCase()) ?? null;
    if (!authorId) { missingParent.push({ legacyId: plan.legacyId, kind: 'author', ref: plan.authorLegacyId }); continue; }
    const expectVenue = plan.venueLegacyId && ctx.venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    const expectEvent = plan.eventLegacyId && ctx.eventIds.has(String(plan.eventLegacyId).toLowerCase())
      ? String(plan.eventLegacyId).toLowerCase() : null;

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('posts').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      let q = admin.from('posts').select('*').eq('author_id', authorId);
      q = plan.row.caption == null ? q.is('caption', null) : q.eq('caption', plan.row.caption);
      if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
      const { data } = await q.limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId }); continue; }
    matched += 1;

    for (const col of POST_COLUMNS) {
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
    if (String(row.author_id).toLowerCase() !== authorId) {
      relationshipMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: 'author_id', expected: authorId, actual: row.author_id, severity: 'error' });
    }
    if ((row.venue_id ? String(row.venue_id).toLowerCase() : null) !== expectVenue) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, field: 'venue_id', expected: expectVenue, actual: row.venue_id,
        severity: plan.venueLegacyId && !expectVenue ? 'info' : 'error',
      });
    }
    if ((row.event_id ? String(row.event_id).toLowerCase() : null) !== expectEvent) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, field: 'event_id', expected: expectEvent, actual: row.event_id,
        severity: plan.eventLegacyId && !expectEvent ? 'info' : 'error',
      });
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = missingRows.length + fieldMismatches.length + createdAtMismatches.length
    + relationshipMismatches.filter((m) => m.severity === 'error').length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingParent, missingRows, fieldMismatches, relationshipMismatches, createdAtMismatches },
  };
}

async function reconcileComments(admin, list, authIdIndex, postIds) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapCommentRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('comments').select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const relationshipMismatches = [];
  const createdAtMismatches = [];
  const missingParent = [];
  const missingRows = [];
  let matched = 0;

  for (const plan of plans) {
    const authorId = authIdIndex.get(String(plan.authorLegacyId).toLowerCase()) ?? null;
    if (!authorId) { missingParent.push({ legacyId: plan.legacyId, kind: 'author', ref: plan.authorLegacyId }); continue; }
    const postId = postIds.has(String(plan.postLegacyId).toLowerCase())
      ? String(plan.postLegacyId).toLowerCase() : null;
    if (!postId) { missingParent.push({ legacyId: plan.legacyId, kind: 'post', ref: plan.postLegacyId }); continue; }

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('comments').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      let q = admin.from('comments').select('*')
        .eq('post_id', postId).eq('author_id', authorId).eq('body', plan.row.body);
      if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
      const { data } = await q.limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId }); continue; }
    matched += 1;

    for (const col of COMMENT_COLUMNS) {
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
    if (String(row.post_id).toLowerCase() !== postId || String(row.author_id).toLowerCase() !== authorId) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id,
        expected: { postId, authorId }, actual: { post_id: row.post_id, author_id: row.author_id }, severity: 'error',
      });
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = missingRows.length + fieldMismatches.length + relationshipMismatches.length + createdAtMismatches.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingParent, missingRows, fieldMismatches, relationshipMismatches, createdAtMismatches },
  };
}

async function reconcileLikes(admin, list, authIdIndex, postIds) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapLikeRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('likes').select('*', { count: 'exact', head: true });

  const createdAtMismatches = [];
  const missingParent = [];
  const missingRows = [];
  const seen = new Set();
  const duplicates = [];
  let matched = 0;

  for (const plan of likesNewestFirst(plans)) {
    const userId = authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
    if (!userId) { missingParent.push({ legacyId: plan.legacyId, kind: 'user', ref: plan.userLegacyId }); continue; }
    const postId = postIds.has(String(plan.postLegacyId).toLowerCase())
      ? String(plan.postLegacyId).toLowerCase() : null;
    if (!postId) { missingParent.push({ legacyId: plan.legacyId, kind: 'post', ref: plan.postLegacyId }); continue; }
    const key = `${postId}::${userId}`;
    if (seen.has(key)) { duplicates.push({ legacyId: plan.legacyId, key }); continue; }
    seen.add(key);

    const { data: row } = await admin.from('likes').select('*')
      .eq('post_id', postId).eq('user_id', userId).maybeSingle();
    if (!row) { missingRows.push({ legacyId: plan.legacyId, key }); continue; }
    matched += 1;
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = missingRows.length + createdAtMismatches.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingParent, duplicates, missingRows, createdAtMismatches },
  };
}

/**
 * @param {object} admin  service-role client
 * @param {{ posts?: object[], comments?: object[], likes?: object[] }} exp
 */
export async function reconcileContent(admin, exp = {}) {
  const authIdIndex = await listAuthIdIndex(admin);
  const venueIds = await loadVenueIds(admin);
  const eventIds = await loadEventIds(admin);
  const postIds = await loadPostIds(admin);

  const posts = await reconcilePosts(admin, exp.posts, { authIdIndex, venueIds, eventIds });
  const comments = await reconcileComments(admin, exp.comments, authIdIndex, postIds);
  const likes = await reconcileLikes(admin, exp.likes, authIdIndex, postIds);

  return { pass: posts.pass && comments.pass && likes.pass, posts, comments, likes };
}
