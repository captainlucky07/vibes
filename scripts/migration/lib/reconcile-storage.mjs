/**
 * Phase 1 Step 13 — STORAGE reconciliation. READ-ONLY. Never writes, never fixes.
 *
 * For every media column Step 13 owns:
 *   - a value that is still a Base44 / Wix CDN URL where a path is expected
 *     → `unmigrated`  (severity: info — the migration simply has more to do)
 *   - a value that is a Storage path but whose object is missing from the
 *     `media` bucket → `dangling`  (severity: error)
 *   - an external URL / empty / a path with a real object → OK
 *
 * Optionally (`{ orphans: true }`) walks the `media` bucket and reports objects
 * that no column references.
 */
import {
  SOURCE_SPEC, MEDIA_BUCKET, classifyMediaValue, isStoragePath,
} from './storage.mjs';

async function objectExists(admin, bucketPrefixedPath) {
  const parts = String(bucketPrefixedPath).split('/');
  const bucket = parts.shift();
  const name = parts.pop();
  const folder = parts.join('/');
  if (bucket !== MEDIA_BUCKET || !name) return false;
  const { data, error } = await admin.storage.from(MEDIA_BUCKET).list(folder, { search: name, limit: 100 });
  if (error) return false;
  return (data ?? []).some((o) => o.name === name);
}

export async function reconcileStorage(admin, { onlyTable = null, orphans = false } = {}) {
  const unmigrated = [];
  const dangling = [];
  const externalKept = [];
  const referenced = new Set();
  let migrated = 0;
  let scanned = 0;

  for (const spec of SOURCE_SPEC) {
    if (onlyTable && spec.table !== onlyTable) continue;
    const selectCols = ['id', ...spec.cols, ...spec.arrayCols, ...(spec.deletedCol ? [spec.deletedCol] : [])];

    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from(spec.table).select(selectCols.join(',')).range(from, from + 999);
      if (error) throw error;
      if (!data || data.length === 0) break;

      for (const row of data) {
        if (spec.deletedCol && row[spec.deletedCol]) continue;
        const values = [];
        for (const col of spec.cols) values.push({ col, v: row[col] });
        for (const col of spec.arrayCols) {
          (Array.isArray(row[col]) ? row[col] : []).forEach((v, i) => values.push({ col: `${col}[${i}]`, v }));
        }

        for (const { col, v } of values) {
          const c = classifyMediaValue(v);
          if (c.kind === 'empty' || c.kind === 'malformed') continue;
          scanned += 1;
          if (c.kind === 'base44') {
            unmigrated.push({ table: spec.table, id: row.id, col });
          } else if (c.kind === 'external') {
            externalKept.push({ table: spec.table, id: row.id, col });
          } else if (c.kind === 'path' && isStoragePath(v)) {
            migrated += 1;
            referenced.add(String(v));
            const ok = await objectExists(admin, v);
            if (!ok) dangling.push({ table: spec.table, id: row.id, col, path: v, severity: 'error' });
          }
        }
      }
      if (data.length < 1000) break;
    }
  }

  const orphanObjects = [];
  if (orphans) {
    // shallow walk: media/{domain}/{id}/*
    const domains = [...new Set(SOURCE_SPEC.map((s) => s.domain))];
    for (const d of domains) {
      const { data: ids } = await admin.storage.from(MEDIA_BUCKET).list(d, { limit: 1000 });
      for (const idFolder of ids ?? []) {
        const prefix = `${d}/${idFolder.name}`;
        const { data: files } = await admin.storage.from(MEDIA_BUCKET).list(prefix, { limit: 1000 });
        for (const f of files ?? []) {
          const full = `${MEDIA_BUCKET}/${prefix}/${f.name}`;
          if (!referenced.has(full)) orphanObjects.push(full);
        }
      }
    }
  }

  const hard = dangling.length;
  return {
    pass: hard === 0,
    totals: {
      scanned,
      migratedPaths: migrated,
      stillOnBase44: unmigrated.length,
      externalKept: externalKept.length,
      dangling: dangling.length,
      orphans: orphanObjects.length,
    },
    discrepancies: { unmigrated, dangling, externalKept, orphanObjects },
  };
}
