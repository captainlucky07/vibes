import { describe, it, expect } from 'vitest';
import {
  classifyMediaValue, isHttpUrl, isStoragePath,
  mediaMovedToStorage, mediaArrayMovedToStorage,
  destinationPath, migrateMediaValue, SOURCE_SPEC, MEDIA_BUCKET,
  STORAGE_MIGRATION_VERSION,
} from '../lib/storage.mjs';

const B44 = 'https://media.base44.com/images/public/abc.png';
const WIX = 'https://static.wixstatic.com/media/xyz.jpg';
const EXT = 'https://cdn.instagram.com/p/photo.jpg';
const PATH = 'media/venues/abc/xyz.jpg';

describe('classifyMediaValue', () => {
  it('recognises every class', () => {
    expect(classifyMediaValue('').kind).toBe('empty');
    expect(classifyMediaValue(null).kind).toBe('empty');
    expect(classifyMediaValue(B44).kind).toBe('base44');
    expect(classifyMediaValue(WIX).kind).toBe('base44');
    expect(classifyMediaValue('https://sub.base44.com/x.png').kind).toBe('base44');
    expect(classifyMediaValue(EXT).kind).toBe('external');
    expect(classifyMediaValue(PATH).kind).toBe('path');
    expect(classifyMediaValue('uploads/uid/f.png').kind).toBe('path');
    expect(classifyMediaValue('not a url or path').kind).toBe('malformed');
    expect(classifyMediaValue('http://[bad').kind).toBe('malformed');
  });
});

describe('isHttpUrl / isStoragePath', () => {
  it('are mutually exclusive for real values', () => {
    expect(isHttpUrl(B44)).toBe(true);
    expect(isStoragePath(B44)).toBe(false);
    expect(isStoragePath(PATH)).toBe(true);
    expect(isHttpUrl(PATH)).toBe(false);
  });
});

describe('mediaMovedToStorage — the reconcile-drift guard', () => {
  it('true only when a migratable URL became a Storage path', () => {
    expect(mediaMovedToStorage(B44, PATH)).toBe(true);
    expect(mediaMovedToStorage(WIX, 'uploads/x/y.png')).toBe(true);
    expect(mediaMovedToStorage(EXT, PATH)).toBe(false);      // external URLs are left as-is
    expect(mediaMovedToStorage(B44, B44)).toBe(false);       // not migrated yet
    expect(mediaMovedToStorage(null, PATH)).toBe(false);
  });
  it('array variant is element-wise + length-checked', () => {
    expect(mediaArrayMovedToStorage([B44, WIX], ['media/venues/a/1.jpg', 'media/venues/a/2.jpg'])).toBe(true);
    expect(mediaArrayMovedToStorage([B44, WIX], ['media/venues/a/1.jpg'])).toBe(false); // length
    expect(mediaArrayMovedToStorage([], [])).toBe(false);
  });
});

describe('destinationPath', () => {
  it('is media/{domain}/{id}/{uuid}.{ext}', () => {
    const p = destinationPath('venues', 'abc-123', 'jpg');
    expect(p).toMatch(/^media\/venues\/abc-123\/[0-9a-z-]+\.jpg$/);
  });
  it('normalises jpeg → jpg and unknown → bin', () => {
    expect(destinationPath('avatars', 'u', 'jpeg')).toMatch(/\.jpg$/);
    expect(destinationPath('avatars', 'u', 'tiff')).toMatch(/\.bin$/);
  });
});

describe('migrateMediaValue — pure classification / dry-run', () => {
  const admin = {};
  it('leaves an already-migrated path, an external URL, empty, and malformed untouched', async () => {
    expect((await migrateMediaValue(admin, { value: PATH, domain: 'venues', entityId: 'x', apply: true })).action).toBe('skip(path)');
    expect((await migrateMediaValue(admin, { value: EXT, domain: 'venues', entityId: 'x', apply: true })).action).toBe('skip(external)');
    expect((await migrateMediaValue(admin, { value: '', domain: 'venues', entityId: 'x', apply: true })).action).toBe('skip(empty)');
    expect((await migrateMediaValue(admin, { value: 'junk', domain: 'venues', entityId: 'x', apply: true })).action).toBe('skip(malformed)');
  });

  it('a 404 / network failure is reported and the value is kept', async () => {
    const notFound = async () => ({ ok: false, status: 404 });
    const r = await migrateMediaValue(admin, { value: B44, domain: 'venues', entityId: 'x', apply: true, fetchImpl: notFound });
    expect(r.action).toBe('skip(unreachable)');
    expect(r.newValue).toBe(B44);

    const throws = async () => { throw new Error('ECONNREFUSED'); };
    const r2 = await migrateMediaValue(admin, { value: B44, domain: 'venues', entityId: 'x', apply: true, fetchImpl: throws });
    expect(r2.action).toBe('skip(unreachable)');
    expect(r2.newValue).toBe(B44);
  });

  it('dry-run for a migratable URL returns would-migrate + a destination path, writes nothing', async () => {
    const okFetch = async () => ({
      ok: true, status: 200,
      headers: { get: () => 'image/png' },
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    const r = await migrateMediaValue(admin, { value: B44, domain: 'venues', entityId: 'v1', apply: false, fetchImpl: okFetch });
    expect(r.action).toBe('would-migrate');
    expect(r.newValue).toMatch(/^media\/venues\/v1\/[0-9a-z-]+\.png$/);
  });
});

describe('SOURCE_SPEC', () => {
  it('covers exactly the Step 13 media columns', () => {
    const byTable = Object.fromEntries(SOURCE_SPEC.map((s) => [s.table, s]));
    expect(byTable.profiles.cols).toEqual(['avatar_path']);
    expect(byTable.venues.cols).toEqual(['logo_path', 'cover_path']);
    expect(byTable.venues.arrayCols).toEqual(['photos']);
    expect(byTable.events.arrayCols).toEqual(['photos']);
    expect(byTable.posts.cols).toEqual(['media_path', 'author_avatar']);
    expect(byTable.promoter_profiles.cols).toEqual(['photo_path']);
    // deletedCol only where the table has one
    expect(byTable.artists.deletedCol).toBeNull();
    expect(byTable.venues.deletedCol).toBe('deleted_at');
  });
  it('has a version marker + a bucket', () => {
    expect(STORAGE_MIGRATION_VERSION).toMatch(/step13/);
    expect(MEDIA_BUCKET).toBe('media');
  });
});
