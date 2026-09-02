#!/usr/bin/env node
/**
 * Phase 1 Step 11 / 22 — Base44 content-domain EXPORT (staging migration input).
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-content.mjs --out staging-content.json [--dry-run]
 *
 * Source      : Base44 `Post`, `Comment`, `Like`.
 * Destination : `public.posts` / `public.comments` / `public.likes`, via
 *               `migrate-content.mjs --file` — which maps `user_id`→`author_id`,
 *               `type`→`media_kind`, keeps `media_url` VERBATIM in `media_path`
 *               (the Storage migration re-homes it later), resolves
 *               venue/event/post FKs (skips, never fabricates), dedupes likes
 *               on `(post_id,user_id)` newest-first, and is idempotent.
 *
 * Output shape: { "posts": [...], "comments": [...], "likes": [...] }
 *
 * No secrets in the output. No production path — see lib/export-base44.mjs.
 */
import {
  parseArgs, assertNotProduction, requireBase44Creds, base44Client, pullAll,
  pickAll, summarize, writeExport,
} from './lib/export-base44.mjs';

const args = parseArgs(process.argv.slice(2));
const out = args.out || 'staging-content.json';
const dryRun = Boolean(args['dry-run']);

assertNotProduction();
const creds = requireBase44Creds();

// Supersets of what `lib/posts.mjs` / `lib/comments.mjs` / `lib/likes.mjs` read,
// plus system + denormalised fields (`venue_name` / `event_name` are re-derived
// on read; `likes_count` / `comments_count` stay static snapshots).
const POST_KEEP = [
  'id', 'created_date', 'updated_date',
  'user_id', 'user_name', 'user_avatar', 'type', 'media_url', 'caption',
  'venue_id', 'venue_name', 'event_id', 'event_name', 'artist_tags',
  'likes_count', 'comments_count', 'status',
];
const COMMENT_KEEP = [
  'id', 'created_date', 'updated_date',
  'post_id', 'user_id', 'user_name', 'user_avatar', 'text', 'status',
];
const LIKE_KEEP = [
  'id', 'created_date', 'updated_date', 'user_id', 'post_id',
];

const base44 = await base44Client(creds);
const [postsRaw, commentsRaw, likesRaw] = await Promise.all([
  pullAll(base44, 'Post', '-created_date'),
  pullAll(base44, 'Comment', '-created_date'),
  pullAll(base44, 'Like', '-created_date'),
]);

const data = {
  posts: pickAll(postsRaw, POST_KEEP),
  comments: pickAll(commentsRaw, COMMENT_KEEP),
  likes: pickAll(likesRaw, LIKE_KEEP),
};

writeExport(out, data, {
  dryRun,
  summaries: [
    summarize('posts', data.posts, ['user_id']),
    summarize('comments', data.comments, ['post_id', 'user_id']),
    summarize('likes', data.likes, ['post_id', 'user_id']),
  ],
});
