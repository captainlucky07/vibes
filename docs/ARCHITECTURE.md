# VIBES — architecture & migration guide

This is the working reference for developing VIBES and for finishing its move off
Base44. It is deliberately concise; the code and the migration files are the
detail.

- [1. Product & architecture](#1-product--architecture)
- [2. The service seam](#2-the-service-seam)
- [3. Supabase structure](#3-supabase-structure)
- [4. Migration strategy](#4-migration-strategy)
- [5. Security model](#5-security-model)
- [6. Base44 exit plan](#6-base44-exit-plan)
- [7. Testing requirements](#7-testing-requirements)
- [8. Production cutover rules](#8-production-cutover-rules)

---

## 1. Product & architecture

VIBES answers **"what is happening tonight?"** — venue and event discovery, a
social layer (follows, posts, check-ins, reviews), a rewards/coins loop, and a
business side (venue owners, promoters, service staff, subscriptions,
promotions, bookings).

Target architecture:

```
        VIBES UI  (React 18 + Vite 6 + Tailwind + shadcn/ui + React Router 6)
           |
        services/*          the provider seam — the ONLY backend entry point
           |
        Supabase
           |-- Auth          (GoTrue)
           |-- Postgres      (schema in supabase/migrations/)
           |-- RLS           (the security boundary)
           |-- Edge Functions (privileged writes; Deno)
           +-- Storage       (media + private documents)

        GitHub = source of truth        Base44 = removed
```

Base44 is **temporary compatibility only**. Do not add new Base44 entities,
functions, SDK usage, or Base44 storage/media URLs. Every new backend capability
is built on Supabase.

Entry: `index.html` -> `src/main.jsx` -> `src/App.jsx` (`AuthProvider` ->
`ProtectedRoute` -> `RoleRoute`). No React StrictMode.

Non-negotiable product rules (unchanged by the migration):

- **Server-side authorization only.** `RoleRoute` / `useActivatedRoles` are UX.
- **Real data only.** No fabricated check-ins, views, trending, or availability.
  Missing data renders an empty state.
- **One ranking implementation:** `src/lib/tonight.js` `rankTonight`. Sponsored
  placement is capped and always flagged.
- **Event status has three independent axes** — publication status, derived
  lifecycle (from timestamps), verification. Never conflate them. The legacy
  `Event.status` field is not used for lifecycle.

---

## 2. The service seam

`src/services/*` is the migration mechanism and must be preserved. UI components
import from `@/services/<domain>` and **never** import a backend client, the
Supabase SDK, the Base44 SDK, or `functions.invoke` directly.

Each domain folder has four files:

| File | Role |
| --- | --- |
| `types.ts` | App-facing contract. Field names are the historical Base44 names (`start_time`, `flyer_url`, `owner_id`, `created_date`). TypeScript enforces that the two providers expose the same shape. |
| `base44.ts` | Live Base44 implementation, via `_base44.ts` (`table<Row>(name)`, `invokeFn(name, payload)`). **Never modified during a cutover.** |
| `supabase.ts` | Supabase implementation — real Postgres/RLS queries + Edge Function calls, mapping rows back to `types.ts`. A `supabasePlaceholder` proxy throws `NotImplementedError` until the domain's step fills this in. |
| `index.ts` | `resolve('<domain>', { base44, supabase })` — picks the module per the flag. |

`_backend.ts`:

- `DEFAULT_PROVIDER = 'base44'`.
- `backendFor(domain)` reads `import.meta.env['VITE_BACKEND_<domain>']`; only the
  literal value `"supabase"` switches a domain, everything else stays Base44.
- `activeBackends()` reports the resolved provider per domain — use it to verify
  a build.

18 domains: `auth, profiles, venues, events, tonight, artists, posts, comments,
follows, reviews, checkins, rewards, businesses, subscriptions, promotions,
bookings, storage, verification`.

`tonight` is a cross-domain aggregator with no table and no data of its own.
Its Supabase provider (`tonight/supabase.ts`, Step 19) is pure orchestration: it
composes the already-migrated sibling providers (`venues`, `events` (+
`event_artists`), `artists`, `posts`, `checkins`) with the same six `Promise.all`
queries the Base44 path uses (same order tokens, same limits, same `where`), and
each sibling maps its rows + enforces its own RLS. The ranking
(`src/lib/tonight.js`) stays 100% client-side and unchanged. A server-side
ranked-rails RPC remains a possible Phase 2 optimisation.

**Rules:**

- No component or hook may call Supabase or Base44 outside `services/*`.
- `base44.ts` stays untouched while migrating a domain — it is the fallback.
- All row-shape translation lives in `supabase.ts`, not in components.

---

## 3. Supabase structure

`supabase/migrations/0001..NNNN` — deterministic order by numeric prefix. The
**entire** target schema already exists (27 tables, 26 enums); only migrated
domains have data loaded so far. `supabase db reset` re-applies the whole set
plus `seed.sql` (catalog data only — no users). Staging and production get the
identical files via `supabase db push`.

| Range | Contents |
| --- | --- |
| 0001-0003 | extensions notes, 26 controlled-vocabulary enums, utility functions |
| 0004 | `profiles`, `user_roles`, `profiles_public` view, new-user trigger |
| 0005 | `businesses`, `business_members`, `business_applications` |
| 0006 | `venues` |
| 0007 | `events` (venue or community, `kind` enum) |
| 0008 | `artists`, `promoter_profiles`, `staff_profiles`, `event_artists` |
| 0009 | `posts`, `comments`, `likes`, `follows`, `reviews` |
| 0010 | `check_ins`, `reward_ledger` |
| 0011 | `subscription_plans`, `promotion_products`, `business_subscriptions`, `campaigns`, `bookings` |
| 0012 | `verification_requests`, `verification_documents` |
| 0013 | `moderation_actions`, `audit_logs` |
| 0014 | helpers: `is_admin()`, `is_moderator()`, `business_member_of()`, `owns_venue()`, `is_privileged_writer()` |
| 0015 | guard triggers: protected-column + append-only enforcement |
| 0016 | grants for `anon` / `authenticated` / `service_role` |
| 0017 | `enable row level security` + all policies |
| 0018 | Storage: `uploads` / `media` / `verification` buckets + `storage.objects` policies; `promoter_profiles.photo_path` (additive) |
| 0019 | `verification_requests.application_id` FK → `business_applications` (additive, nullable, `on delete set null`) |

Edge Functions (`supabase/functions/`): `_shared/auth.ts` + `_shared/http.ts`,
then one folder per function. Pattern:

- `verify_jwt = false` in `config.toml` — the function does its own token
  verification (`resolveCaller` -> GoTrue `auth.getUser(token)`) and owns the 401.
- The service-role client (`serviceClient()`) is constructed **only inside the
  function**. Caller identity is `caller.id` from the verified token, never a
  client-supplied field.
- Strict field whitelists; generic error bodies; top-level try/catch; CORS via
  `_shared/http.ts`.

Live functions: `updateMyProfile`, `deactivateMyAccount`, `createVenue`,
`respondEventArtist`, `respondStaffAssociation`, `awardCheckInCoins`,
`viewVerificationDoc`, `createBusinessApplication`, `submitVerificationDocument`.

`awardCheckInCoins` (Step 12) is the coin-award path: it verifies the caller,
validates the venue (and that any event belongs to it), then — as the service
role — inserts the `check_ins` row **and** the append-only `reward_ledger` row,
relying on the `check_ins_one_reward_per_day` partial unique index so a replay
or a second same-day visit records a `coins_awarded = 0` check-in instead of a
second reward. It recomputes `profiles.coin_balance` from `sum(reward_ledger.delta)`
afterwards; the ledger is the source of truth, the balance is its mirror. On a
ledger-write failure it compensates by zeroing the check-in it just wrote.

`viewVerificationDoc` (Step 13) is the admin-only signed-URL broker: it verifies
the caller is a platform admin (verified token + `user_roles`), then mints a
300-second signed URL for a private `verification` bucket object as the service
role. It never returns the service-role key or the object bytes.

`submitVerificationDocument` (Step 14C) is the verified-caller path for attaching
a private document to a business application: it resolves `application_id →
business_id`, confirms the caller is a member of that business, get-or-creates the
one open `verification_requests` row for the subject (stamping `application_id`),
validates that the supplied storage path sits in the caller's own
`verification/{uid}/` folder and the object exists, then inserts the
`verification_documents` row. Client-supplied `owner_id` / `request_id` are never
trusted; `status` may only be `'uploaded'`. On a document-insert failure it rolls
back a request it just created and removes the just-uploaded object (only when
nothing else references it).

### Storage (Step 13)

Three buckets (migration 0018). The DB stores object **paths**, never URLs; the
domain providers translate on read (`toPublicUrl`) and write (`toStoragePath`),
so components are unchanged and a legacy `media.base44.com` URL passes straight
through.

| Bucket | Visibility | Written by | Path |
| --- | --- | --- | --- |
| `uploads` | public | any signed-in user, **only** under their own `{uid}/` folder (RLS) | `uploads/{uid}/{uuid}.{ext}` |
| `media` | public | the storage migration only (service role — **no** client write policy, like `check_ins`) | `media/{domain}/{entity_id}/{uuid}.{ext}` |
| `verification` | **private** | any signed-in user under their own `{uid}/` folder; read = owner or admin; real access is a signed URL from `viewVerificationDoc` | `verification/{uid}/{uuid}.{ext}` |

`src/services/storage/supabase.ts` is the single translation boundary and the
only place `.storage.from(...)` is called. `uploadFile()` targets `uploads`;
`uploadPrivateFile()` targets `verification`. `storage.objects` RLS keys writes
to the uploader's uid folder (`(storage.foldername(name))[1] = auth.uid()::text`)
+ a `storage_path_is_safe()` check (no `..`, not absolute, safe charset); the
storage HTTP API layers MIME + 25/50 MiB size limits on top.

Per-entity buckets from the Step 13 audit were folded into one `uploads` bucket:
client uploads happen **before** the owning row exists (a new venue's logo, a
verification doc), so an `{entity_id}/` path is impossible without changing the
call sites — a uid-keyed folder is enforceable and IDOR-proof (a user can only
write their own folder; attaching that object to an entity is separately gated by
the entity table's own RLS).

### Businesses / BusinessApplication (Step 14B)

`services/businesses` exposes only the Base44 `BusinessApplication` CRUD
(`list` / `create` / `update`). The fat Base44 record is split across three
Supabase tables (0005): `businesses` (identity), `business_members` (the
`business_owner`), `business_applications` (the vetting workflow). The **Base44
`BusinessApplication.id` is preserved as `business_applications.id`** — the
bridge for the later verification step:
`VerificationDocument.application_id → business_applications.id → business_id → businesses.id`,
and `business_members` ownership satisfies `owns_verification_subject('business')`.

`public.businesses` has **no client INSERT policy**, so
`createBusinessApplication` is an Edge Function: verified caller → get-or-create
the caller's `businesses` + `business_owner` membership (shared `_shared/business.ts`
helper; `createVenue`'s own inline bootstrap is left untouched) → create the
application, atomically, preserving a caller-supplied UUID and returning the
existing open application if one already exists (one-open-per-business).
`updateBusinessApplication` is a direct RLS'd write that routes business fields to
`businesses` (owner/admin) and workflow fields to `business_applications` (owner
while `draft|more_info`, or admin); `reviewed_by: 'admin'` → `reviewer_id =` the
calling admin's uid (suppressed on read — no consumer). `listBusinessApplications`
reads `business_applications` with a `businesses` + linked-`venues.city` embed;
`logo_url` resolves through the Step 13 storage boundary; `owner_email` surfaces
`businesses.contact_email` (the login email is in `auth.users`, not joinable).

**Dropped** Base44-only / write-only `BusinessApplication` fields (no live
consumer): `address`, `website`, `social_links`, `representative_name`,
`license_number`, `category`, `cover_url`, `photos`, `owner_name`,
`representative_id`. (`cover_url` / `photos` are persisted on the venue at submit;
`city` derives from the linked venue.) **No new migration** — 0005 already holds
every mapped field.

### Verification (Step 14C)

`services/verification` exposes the Base44 `VerificationDocument` contract
(`list` / `create`) plus `viewVerificationDoc` (Step 13, unchanged). Supabase
splits it: `verification_documents` (file + metadata) hangs off a
`verification_requests` row (the review lifecycle), which points at the subject
(`subject_type='business'`, `subject_id=businesses.id`) and — via the additive
**migration 0019** — the `business_applications` row that prompted it. That
`application_id` edge is what lets `listVerificationDocuments` return a
document's Base44 `application_id`, which the admin console groups by. The
**Base44 `VerificationDocument.id` is preserved** as `verification_documents.id`.

Reads are direct + RLS'd: `verification_documents_select` is
`uploaded_by = auth.uid() OR is_admin()`, so an owner sees only what they
uploaded and an admin sees all; the list uses an inner `verification_requests`
embed for the `applicant_type` filter. `createVerificationDocument` goes through
the **`submitVerificationDocument` Edge Function** (subject resolution + request
get-or-create + storage-path validation must be one server operation).
`file_uri` is the **private** `verification/{uid}/{uuid}.{ext}` path, never a
public URL — real access is the admin-only 300s signed URL from
`viewVerificationDoc`. Professional-profile verification is unchanged
(`verification_status → 'pending'` on the `artists` service; no document).

**Dropped:** nothing — every Base44 `VerificationDocument` field maps
(`owner_id→uploaded_by`, `applicant_type→subject_type`, `application_id→` the
request link, `document_type→doc_type`, `document_label→doc_label`,
`file_uri→storage_path`). The migration fetches each private Base44 file via a
short-lived signed URL (`@base44/sdk` `CreateFileSignedUrl`) and re-homes it to
the `verification` bucket; a failed download leaves the source untouched and
creates **no** row.

---

## 4. Migration strategy

**One domain at a time**, dependency-ordered, each behind
`VITE_BACKEND_<domain>=supabase` in a staging build only. Per domain:

1. `supabase.ts` provider implementation + row-shape mapping.
2. Edge Function(s) for any privileged write the schema does not allow directly.
3. Migration tooling in `scripts/migration/`:
   - `lib/<domain>.mjs` — pure row mapper; resolves foreign keys against
     already-migrated identities (auth id index, migrated venue/event id sets).
   - `lib/reconcile-<domain>.mjs` — read-only, field-level comparison of source
     vs target (counts, ids/remaps, every field, relationships, timestamps by
     instant). Reports mismatches; never writes.
   - `migrate-<domain>.mjs` — `--file <export> [--apply]`. Dry run = pre-flight +
     plan; `--apply` = write + reconcile.
   - unit tests (pure mappers) + integration tests (against the local stack,
     auto-skip without it).
4. RLS tests, provider tests, browser/staging verification.
5. One commit: `Phase 1 Step N: <domain> domain migration and staging read cutover`.
6. Report (see below). Stop at the step boundary.

**Migration invariants:**

- Never invent a parent record to satisfy a foreign key. An unresolvable row is
  **reported and skipped**, never silently corrupted or attached to a fake
  parent.
- Preserve real-world meaning: timestamps migrate as the same instant; original
  `created_date` is preserved (ranking depends on it).
- Idempotent: re-running `--apply` produces "unchanged", not duplicates or
  churn.
- `scripts/migration/lib/config.mjs` gates `MIGRATION_TARGET` to `local` or
  `staging` — there is no production path in the tooling — and refuses any
  `VITE_`-prefixed secret.

**Status (keep current):**

| Migrated to Supabase (staging) | Still on Base44 |
| --- | --- |
| `auth`, `profiles`, `venues`, `events` (+ `event_artists`), `artists`, `follows`, `reviews`, `posts` (+ `likes`), `comments`, `checkins`, `rewards`, `storage`, `businesses`, `verification`, `bookings`, `subscriptions`, `promotions`, `tonight` | — (all domains migrated) |

Staging build sets
`VITE_BACKEND_auth/profiles/venues/events/artists/follows/reviews/posts/comments/checkins/rewards/storage/businesses/verification/bookings/subscriptions/promotions/tonight=supabase`.
`bookings` depends only on `venues` (+ `events` / `staff`); the sole live create
path is a venue owner (`BizBookings.jsx`), covered by `owns_venue` — no Edge
Function. Base44's denormalised `venue_name` / `event_name` / `venue_owner_id` are
dropped (re-derived via embeds on read); `date`/`time` ↔ `booking_date`/`booking_time`.
`subscriptions` = the plan catalog (`subscription_plans`, public read / admin
write) + `business_subscriptions`. Base44 `business_user_id` → `business_id` via
`business_members` (the caller's `business_owner` row for a write; every user who
can reach the subscription UI has one). `plan_code` / `plan_name` are derived from
the `subscription_plans` embed, never copied onto the row. No Edge Function.
`promotions` = the paid-campaign catalog (`promotion_products`, public read /
admin write) + `campaigns` (private to business members + admins). Base44
`business_user_id` → `business_id` (same bridge); `budget` ↔ `budget_zar`;
`product_code` ↔ `product_id` (by `promotion_products.code`); `venue_name` /
`event_name` / `product_name` derived from embeds and dropped on write; `post_id`
/ `music_preferences` dropped (proven unused). `createCampaign` status is clamped
to `draft` / `pending_payment`. The legacy Base44 `Promotion` (venue-offers
"Offers" tab) has no Supabase table — `listPromotions()` returns `[]` (deferred
to Phase 2). No Edge Function.
`tonight` (Step 19 — final domain) has no table, no data, no migration tooling.
`tonight/supabase.ts` composes the five migrated source providers (`venues`,
`events` (+ `event_artists`), `artists`, `posts`, `checkins`) with the identical
six queries the Base44 path runs; each sibling maps its rows and enforces its own
RLS, so no private business / campaign / budget data can reach the feed. Ranking
(`src/lib/tonight.js`) stays client-side and unchanged; `Home.jsx` is unchanged.
No schema change, no RPC, no Edge Function, no service-role use.
`verification` needs `storage` + `businesses` on Supabase too (private uploads +
the `application_id` bridge).
`businesses` = the `BusinessApplication` CRUD; the `businesses` / `business_members`
identity is already synthesised for every venue owner (Step 7 `createVenue`).
Production sets no flags (all Base44). `event_artists` follows
`VITE_BACKEND_events`; **`likes` follow `VITE_BACKEND_posts`** (`createLike` /
`deleteLikes` are part of the `posts` contract, not a separate `services/likes`).
`checkins` and `rewards` are separate flags but move together — a check-in writes
a reward and the coin balance is a `rewards`-domain read. `storage` can move on
its own (the domain providers translate paths regardless of the `storage` flag —
they only need the media to actually be in Storage, which the migration does).

**Dependency-aware order** (derived from foreign keys + the Base44 functions, not
a fixed list — re-check before each step):

1. ~~`artists` / `promoter_profiles` / `staff_profiles` + `event_artists`~~ — **done (Step 9)**: `respondEventArtist` + `respondStaffAssociation` Edge Functions.
2. ~~`follows`, `reviews`~~ — **done (Step 10)**: direct RLS'd providers, no Edge Function. `follows` polymorphic `target_id` → typed FK columns; `reviews` `text`↔`body` + `user_name` derived.
3. ~~`posts`, `comments`~~ (+ `likes`) — **done (Step 11)**: direct RLS'd, no Edge Function. `type`↔`media_kind` (checkin↔none), `media_url`↔`media_path` (Base44 CDN URLs kept), `venue_name`/`event_name` + comment `user_name`/`user_avatar` derived via embeds. Media stays on the Base44 CDN — storage is its own step.
4. ~~`storage`~~ — **done (Step 13)**: `uploads` / `media` / `verification`
   buckets + `storage.objects` RLS (0018). Provider is the single path⇄URL
   translation boundary; `migrate-storage.mjs` downloads Base44/Wix CDN URLs and
   rehomes them to `media/{domain}/{id}/…`. `viewVerificationDoc` Edge Function
   built + tested; verification-document **object copy** deferred to the
   verification step. Legacy CDN URLs still render (pass-through).
5. ~~`checkins` + `rewards`~~ — **done (Step 12)**: `awardCheckInCoins` Edge
   Function writes the check-in + append-only ledger row as the service role;
   `rewards` provider is read-only (ledger + synthesised labels). Check-in
   history is migrated as facts; opening balances are NOT re-migrated (Step 5).
6. ~~`businesses` / `business_applications`~~ — **done (Step 14B)**:
   `createBusinessApplication` Edge Function bootstraps `businesses` +
   `business_owner` membership + the application (Base44 UUID preserved).
   `migrate-business-applications.mjs` reuses the `createVenue`-synthesised
   business per owner. Establishes the verification bridge. Then `subscriptions`,
   `promotions`, `bookings`.
7. ~~`verification`~~ — **done (Step 14C)**: `createVerificationDocument` →
   `submitVerificationDocument` Edge Function (subject resolution +
   `verification_requests` get-or-create + storage-path validation);
   `listVerificationDocuments` direct RLS'd read. Migration 0019 adds
   `verification_requests.application_id` so a document round-trips to its Base44
   `application_id`. `migrate-verification.mjs` fetches each private Base44 file
   via a signed URL and re-homes it; a failed download creates no row.
8. ~~`bookings`~~ — **done (Step 16)**: `bookings/supabase.ts` (list/create/update,
   direct RLS'd — `owns_venue(venue_id)` covers the venue-owner create path, no
   Edge Function). `date`↔`booking_date`, `time`↔`booking_time`; denormalised
   `venue_name`/`event_name`/`venue_owner_id` dropped. `migrate-bookings.mjs`
   preserves the Base44 `Booking.id`, skips an unresolved venue (NOT NULL +
   restrict), nulls an unresolved event/staff, maps `created_by_id → customer_id`,
   generates a `reference` when absent.
9. ~~`subscriptions`~~ — **done (Step 17)**: `subscriptions/supabase.ts`
   (list/create/update for both `subscription_plans` and `business_subscriptions`,
   direct RLS'd — `updateSubscriptionPlan` is admin-only RLS, `createBusinessSubscription`
   resolves the caller's `business_owner` business, no Edge Function). `plan_code`
   / `plan_name` derived from a `subscription_plans` embed. `migrate-subscriptions.mjs`
   upserts the catalog by `code`, resolves `business_user_id → business_id` and
   `plan_code → plan_id`, one subscription per business (newest wins), skips (never
   fabricates) an unresolved user / business / plan.
10. ~~`promotions`~~ — **done (Step 18)**: `campaigns` + `promotion_products`
   provider (direct RLS'd, no Edge Function). `business_user_id → business_id`
   (Step-17 bridge), `budget ↔ budget_zar`, `product_code ↔ product_id` (by
   `code`), denormalised names via embeds, `post_id`/`music_preferences` dropped,
   `createCampaign` status clamped to `draft`/`pending_payment`.
   `migrate-promotions.mjs` upserts the catalog by `code`, resolves the campaign's
   business + product, skips (never fabricates) an unresolved user/business. The
   legacy `Promotion` is deferred to Phase 2 — `listPromotions()` returns `[]`
   (no table, no migration, no React change — D1 = D).
11. ~~`tonight`~~ — **done (Step 19 — final domain)**: `tonight/supabase.ts` is
   pure orchestration — it composes the five migrated source providers (`venues`,
   `events` (+ `event_artists`), `artists`, `posts`, `checkins`) with the same six
   `Promise.all` queries the Base44 path runs (same order tokens, limits, `where`).
   No table, no data, no migration tooling, no RPC, no Edge Function, no schema
   change. Each sibling maps its rows + enforces its own RLS. The ranking
   (`src/lib/tonight.js`) and `Home.jsx` are unchanged. A server-side ranked-rails
   RPC stays a possible Phase 2 optimisation.
12. admin surfaces — re-verify each flow after its domain moves.

Known schema gaps to resolve **before** the affected step (do not create a
migration for these without sign-off):

- **CommunityEvent** — Base44 carries `event_type`, `privacy`, `rules`, `lat`,
  `lng`, and a moderation state with no `public.events` column. Decide: extend
  `events` or add `community_events`.
- ~~**Promotion** (legacy per-venue offers)~~ — **decided (Step 18, D1 = D):**
  deferred to Phase 2. `listPromotions()` returns `[]` on Supabase — no table, no
  migration, no React change; the "Offers" tab keeps its (always-empty) state.
- **Step 9 (artists) — decisions carried, no schema change made:**
  - ~~`PromoterProfile.photo_url` has no `public.promoter_profiles` column.~~
    **Resolved (Step 13):** `promoter_profiles.photo_path` added (migration 0018,
    additive); `artists/supabase.ts` now persists + resolves it. The Step-9
    migration tooling still does not backfill it (no promoter photo data).
  - Staff-association approval also sets `verification_status='verified'` (the
    Base44 coupling, **preserved** — `AdminVerifications.jsx` has no separate
    staff-identity-verification action). Decouple as a follow-up (a small UI
    change, no schema change).
  - `guard_pro_verification` / `guard_staff_assoc` are `BEFORE UPDATE` only; a
    direct INSERT with a privileged status is not DB-blocked (true on Base44
    too). Step 9 providers do not forward `verification_status` /
    `association_status` on CREATE. Follow-up: `BEFORE INSERT` guards.
  - `EventArtist.role` (free text) has no column — the `public.ea_billing` enum
    is used, defaulting to `'support'` (the app only sends `'performer'` and
    never displays it).
- **Step 10 (follows + reviews) — decisions carried, no schema change made:**
  - `venues.follower_count` / `artists.follower_count` stay a **static
    snapshot** (migrated from Base44, not `count(follows)`). Nothing in Base44
    or the app keeps them live. Making them live = a `follows` insert/delete
    trigger + backfill = a future, separately-approved schema + behavior
    change. Not done in Step 10.
  - `Review.text` → `reviews.body` (field-name mapping) and `Review.user_name`
    (no column → derived from `profiles.display_name`) are handled entirely in
    `reviews/supabase.ts`.
  - Supabase's `unique(follower_id, target_type, target_id)` and
    `unique(venue_id, author_id)` are **stricter** than Base44 (which allows
    duplicates). The migration dedupes (newest kept, rest reported); the
    providers treat a follow unique-violation as idempotent success and a
    review unique-violation as a clear "already reviewed" message.
  - `reviews.rating CHECK (1..5)`: a Base44 review with a non-integer or
    out-of-range rating is `unmappable` (skipped + reported — **never**
    silently rounded); `createReview` surfaces the DB error.
- **Step 11 (posts + comments + likes) — decisions carried, no schema change:**
  - **Media stays on the Base44 CDN.** `media_url` ↔ `media_path` verbatim;
    Step 11 migrates posts at the data/service layer only. The dedicated
    Storage migration is a later step and never rewrites these URLs.
  - `posts.likes_count` / `posts.comments_count` stay **static snapshots** (like
    `follower_count`). Making them live = insert/delete triggers on
    `likes` / `comments` + a backfill = a future, separately-approved change.
  - `Post.type` (photo|video|checkin) ↔ `media_kind` (photo|video|none):
    `checkin` ↔ `none` (the app uses "checkin" to mean "post with no media").
  - `Post.venue_name` / `Post.event_name` and `Comment.user_name` /
    `Comment.user_avatar` have no columns — derived on read (`venues(name)` /
    `events(title)` / `profiles_public`). The `profiles_public` embed needs the
    `!author_id` FK hint (`likes` / `comments` create a second m2m relationship).
  - `public.likes` PK is `(post_id, user_id)` — no `id` column. Migration drops
    the Base44 `Like.id`; the provider's `LikeRef` is `{ user_id, post_id }`.
  - **Venue-owner post moderation** (`BizContent` hides a customer's post at
    their venue): `posts_update` is `author OR moderator`, so a venue owner
    can only moderate their *own* posts. This is the same limitation as Base44
    (`created_by_id OR admin`). `updatePost` throws "not permitted" for a
    non-owner non-moderator. Fixing it (venue-scoped moderation) is a future
    decision — not done in Step 11.
- **Step 12 (check-ins + rewards) — decisions carried, NO schema change:**
  - **No schema change was needed.** The `check_ins_one_reward_per_day` partial
    unique index (`unique(user_id, venue_id, checkin_local_day) where
    coins_awarded > 0`, migration 0010) already is the replay / one-reward-per-
    venue-per-day guard. `checkin_local_day` is set by a `BEFORE INSERT` trigger
    from the venue timezone.
  - **Reward reasons.** `public.reward_reason` is a 4-value enum
    (`check_in|referral|adjustment|promo`); Base44 `RewardTransaction.reason` is
    free text. `rewards/supabase.ts` synthesises a human label from the enum +
    `ref_type` (opening-balance rows → `"Opening balance"`), keeping the raw enum
    in a `reason_code` field.
  - **Opening balances are NOT re-migrated.** Step 5 already loaded each user's
    full coin balance as one `reward_ledger` row (`reason='adjustment'`,
    `ref_type='migration:opening_balance'`) whose `delta` equals the sum of all
    historical Base44 rewards. Migrating `RewardTransaction` history would
    double-count. `migrate-engagement.mjs` migrates check-in **facts** only
    (`coins_awarded` carried as a number, no new ledger row) and uses the
    `rewards` export solely for read-only invariant checks
    (`coin_balance == sum(delta) == latest balance_after`; opening `delta` ==
    sum of Base44 deltas).
  - **A migrated reward-bearing duplicate** (a second Base44 check-in for the
    same user/venue/day with coins) is inserted with `coins_awarded = 0` + a
    note — the coins are already in the opening balance. This zeroing is sticky
    across re-runs (the engine never bumps it back up).
  - **`awardCheckInCoins` is not fully atomic in one statement** — it inserts the
    check-in, then the ledger row, then recomputes the balance. A ledger-insert
    failure compensates by zeroing the just-written check-in. Under rare
    concurrent cross-venue check-ins the per-row `balance_after` snapshot may
    skew, but it is never displayed and `sum(delta)` (each delta server-set to
    exactly `CHECK_IN_REWARD`) stays authoritative. A single `plpgsql` RPC would
    tighten this — deferred, not required (matches Base44's non-atomic
    `awardCheckInCoins.js`).
  - **`CHECK_IN_REWARD = 10`** in the Edge Function (Base44 uses the same value).
    No GPS / QR / time-window validation yet — `verified: false`,
    `method: 'manual'` — identical to Base44's current behaviour ("Phase 7").
- **Step 13 (storage) — decisions carried:**
  - **DB stores paths, not URLs.** The domain providers are the single
    translation boundary (`toPublicUrl` on read, `toStoragePath` on write). A
    `http(s)://` value (legacy Base44 CDN / external) passes through untouched —
    migration is incremental and existing media keeps rendering.
  - **Additive schema:** `promoter_profiles.photo_path` (migration 0018). No
    other schema change; `venues.videos` was NOT added (the venues migration
    never referenced it — the `BizVenue` video uploader remains a Step-7 no-op).
  - **Bucket layout deviates from the audit's per-entity design:** one `uploads`
    bucket (client, uid-keyed), one `media` bucket (migration output,
    service-role-write-only), one private `verification` bucket. Client uploads
    happen before the owning row exists, and call sites can't change, so an
    `{entity_id}/` path was not possible; uid-keying is enforceable + IDOR-proof.
  - **No image transformation** (Supabase Pro only) — public media renders as a
    plain `<img>` via the existing `<Image>` fallback. Not a blocker.
  - **`<Image>` (`image-helpers.js`) Wix/Base44 transform hosts are unchanged** —
    a Supabase public URL simply doesn't match and falls back to `<img>`.
  - **Verification documents:** the private bucket + `viewVerificationDoc` Edge
    Function are built and tested; `verification/supabase.ts` wires only
    `viewVerificationDoc`. `listVerificationDocuments` / `createVerificationDocument`
    and the **object copy** are deferred to the verification-domain step (they
    need the `verification_requests` model + a Base44 signed URL per file).
  - **Reconcile drift:** `reconcile-venues.mjs` / `reconcile-events.mjs` learned
    `mediaMovedToStorage` — a media column that Step 13 rewrote from a CDN URL to
    a Storage path is not a source↔target mismatch; `reconcile-storage.mjs` owns
    verifying those.
- **Step 14B (businesses / BusinessApplication) — decisions carried, NO new migration:**
  - **`createBusinessApplication` is an Edge Function** — `public.businesses` has
    no client INSERT policy. It bootstraps `businesses` + the `business_owner`
    membership + the application atomically (rolls back a freshly-created
    business if the application insert fails). Overlaps `createVenue`'s bootstrap;
    the two stay independent — the shared get-or-create lives in
    `supabase/functions/_shared/business.ts`, `createVenue` is unchanged.
  - **The Base44 `BusinessApplication.id` is preserved** as
    `business_applications.id` — no `legacy_application_id` column. Bridge:
    `VerificationDocument.application_id → business_applications.id → business_id
    → businesses.id`.
  - **Dropped write-only fields** (no live consumer): `address`, `website`,
    `social_links`, `representative_name`, `license_number`, `category`,
    `cover_url`, `photos`, `owner_name`, `representative_id`. `city` derives from
    the linked venue (`undefined` until a venue is linked); `owner_email`
    surfaces `businesses.contact_email`.
  - **Behaviour change:** starting the register wizard now eagerly creates a
    permanent `businesses` row + owner membership (Base44: a draft application
    was nothing permanent). Role activation is unaffected — a draft application
    already counted.
  - **`reviewed_by: 'admin'`** (a literal string in the Base44 UI) → `reviewer_id
    =` the calling admin's uid; suppressed from the read shape.
  - **One open application per business** (`business_applications_open_uniq`) is
    stricter than Base44 — `createBusinessApplication` returns the existing open
    row; the migration processes newest-first and reports later duplicates as
    `skipped(duplicate-open)` / `deduplicatedOpen`.
  - The verification-document / `verification_requests` migration is **NOT** in
    this step.
- **Step 14C (verification) — decisions carried:**
  - **Additive migration 0019** — `verification_requests.application_id` (nullable
    FK → `business_applications`, `on delete set null`). The schema linked a
    request to a *business*, not an *application*, so a document's Base44
    `application_id` could not be recovered on read (the admin console groups by
    it). No RLS / guard / enum / existing-column change; 0001–0018 untouched.
  - **`createVerificationDocument` is an Edge Function** (`submitVerificationDocument`)
    — subject resolution (`application_id → business_id`), membership check,
    `verification_requests` get-or-create (stamping `application_id`), and
    storage-path validation (own `verification/{uid}/` folder, object exists) are
    one server operation. `listVerificationDocuments` is a direct RLS'd read.
  - **The Base44 `VerificationDocument.id` is preserved** as
    `verification_documents.id`. No fields dropped — every Base44 field maps.
  - **`file_uri` stays a private path** (`verification/{uid}/{uuid}.{ext}`), never
    a public URL. Access is the admin-only 300s signed URL (`viewVerificationDoc`,
    unchanged).
  - **One open `verification_request` per business** — all of a business's
    documents attach to it; the request carries the newest `application_id`. The
    migration fetches each private Base44 file via `CreateFileSignedUrl` and
    re-homes it; a failed download leaves the source untouched and creates no row.
    `reconcile-verification.mjs` covers preserved-id / subject / dangling-object /
    field / one-open-request, plus `--orphans` (unreferenced bucket objects, info).
  - `viewVerificationDoc` still returns its `document` field in raw Supabase
    column shape (no consumer reads it) — left unchanged.
  - **No React component changed.** `DocUpload.jsx` / `Verification.jsx` /
    `AdminBusinessApps.jsx` consume the same Base44-shaped provider return.
- **Step 16 (bookings) — decisions carried, NO new migration:**
  - **No Edge Function.** `bookings_insert` = `is_admin() OR owns_venue(venue_id)
    OR customer_id = auth.uid()`. The only live create path is a venue owner
    (`BizBookings.jsx`), covered by `owns_venue` (true for any `business_member`).
    `bookings` has no privileged column and no guard trigger.
  - **Base44 `Booking.id` preserved** as `bookings.id`.
  - **`date` ↔ `booking_date`, `time` ↔ `booking_time`** (`HH:MM:SS` normalised
    to `HH:MM` on read). **Dropped** (no Supabase column, no consumer):
    `venue_name`, `event_name`, `venue_owner_id`; `venue_name` / `event_name` are
    re-derived from `venues(name)` / `events(title)` embeds on read.
  - **`customer_id`** is not a Base44 field. The client provider never sets it
    (whitelist omits it) and never surfaces it. The migration sets it from the
    Base44 `created_by_id` — mirroring Base44's `created_by_id` read grant onto
    `bookings_select`'s `customer_id = auth.uid()` clause. NULL if unresolved.
  - **`reference`** (NOT NULL, unique): a generated `VB-MIG-…` reference fills a
    missing one; a unique collision on apply regenerates and retries.
  - An unresolved `venue_id` → `skipped(venue-unresolved)` (NOT NULL + restrict —
    never fabricated). Unresolved `event_id` / `preferred_staff_id` → null + note.
- **Step 17 (subscriptions) — decisions carried, NO new migration:**
  - **No Edge Function.** `subscription_plans_write` = `is_admin()` (admin uses
    the provider with an admin session); `business_subscriptions_insert` =
    `business_member_of(business_id) = 'business_owner' AND status = 'requested'`.
    The provider resolves the caller's OWNED `business_id` from `business_members`
    (never a client `business_user_id`) and forces `status = 'requested'`.
  - **`business_user_id → business_id`** via `business_members` — the established
    bridge. `RoleRoute role="business"` (the only gate to the subscription UI) is
    `bizApps.length > 0 || ownedVenues.length > 0`; both imply a Step-14B/Step-7
    bootstrapped `businesses` row with a `business_owner` membership, so a plain
    client insert always has an owned business to attach to.
  - **`plan_code` / `plan_name`** are derived from the
    `subscription_plans(code, name)` embed — never copied onto the subscription
    row. `venue_id` / `venue_name` (Base44 denormalised) are DROPPED.
  - **Base44 ids preserved**: `BusinessSubscription.id`; a `SubscriptionPlan.id`
    only on a fresh catalog insert (an existing row matched on `code` keeps its
    id — the seed's plans included).
  - **One subscription per business** (the app already treats it that way): the
    migration processes newest-first, keeps the first, later rows →
    `skipped(superseded)`. An unresolved user / business / plan is
    `skipped(...)` and reported, never fabricated.
- **Step 18 (promotions) — decisions carried, NO new migration (D8):**
  - **No Edge Function.** `promotion_products_write` = `is_admin()`;
    `campaigns_insert` = `business_member_of(business_id) IS NOT NULL`. The
    provider resolves the caller's OWNED `business_id` (never a client
    `business_user_id`) and **clamps `createCampaign` status to `draft` /
    `pending_payment`** (D5). `campaigns` stays private (member/admin RLS) —
    `budget_zar` / `admin_feedback` never leak.
  - **`business_user_id → business_id`** via `business_members` (the Step-17
    bridge). `budget → budget_zar`; `product_code → product_id` (lookup on
    `promotion_products.code`); `venue_name` / `event_name` / `product_name`
    derived from `venues(name)` / `events(title)` / `promotion_products(name, code)`
    embeds and **dropped on write**.
  - **`post_id` and `music_preferences` are DROPPED** (D3/D4) — proven zero
    reads/writes across the whole tree, no FK/grouping role.
  - **Base44 ids preserved**: `Campaign.id` (v4 UUID); a `PromotionProduct.id`
    only on a fresh catalog insert (an existing row matched on `code` — the
    seed's `boost_event`/`feature_venue`/`city_takeover` included — keeps its id).
  - **Legacy `Promotion` (D1 = D):** no table, no migration. `listPromotions()`
    returns `[]`. The `VenueProfile` "Offers" tab is unchanged and keeps its
    empty state (nothing ever created a `Promotion`).
  - An unresolved user / business → `skipped(...)` and reported, never
    fabricated. Unresolved `venue_id` / `event_id` / `product_code` → null + note.
- **Step 19 (tonight) — FINAL domain, NO migration, NO schema change:**
  - **Architecture E (hybrid provider).** `tonight` has no table, no entity, no
    data. `tonight/supabase.ts` composes the five already-migrated source
    providers — `venues.listVenues`, `events.listEvents`, `events.listEventArtists`,
    `artists.listArtists`, `posts.listPosts`, `checkins.listCheckIns` — with the
    exact six `Promise.all` queries the Base44 path runs (same order tokens
    `-vibe_score` / `-start_time` / `-created_date` / `-follower_count`, same
    limits `60/80/120/40/24/100`, same `where {status:'active'}` on posts).
    Precedent: `businesses/supabase.ts` importing `../storage/supabase`.
  - **No new query surface.** No direct table access, no RPC, no Edge Function,
    no `getSupabase()` / service-role use in the provider — only sibling calls.
  - **Ranking is untouched.** `src/lib/tonight.js` (`rankTonight`,
    `lifecycleStatus`, `isTonightEvent`, `trendingScore`, `RANKING_WEIGHTS`,
    `DEFAULT_TIMEZONE = 'Africa/Johannesburg'`) stays 100% client-side and byte
    unchanged; its regression tests (`src/lib/tonight.test.js`) are unchanged.
    `Home.jsx` (the sole `getTonightFeed` consumer) is unchanged.
  - **RLS inherited.** Every source list is filtered by its own domain's SELECT
    policy (`venues` / `artists` / `event_artists` / `check_ins` = `using (true)`;
    `events` = published-or-owner; `posts` = active-or-author), so no private
    business / campaign / budget / draft data can reach the feed. Verified by a
    provider test (an owner's draft event is absent from a stranger's feed).
  - **`params.city`** is accepted (forward-compat with a future server-ranked
    API) but unused — `Home.jsx` still filters by city itself, identical to Base44.

---

## 5. Security model

**RLS is the real boundary.** Providers add defence-in-depth whitelists but never
rely on them.

- Every table has RLS enabled, default-deny (migration 0017). Public read only
  where the product needs it (`venues`, published `events`, `artists`, active
  `posts`, `follows`, `likes`, `check_ins`, active `reviews`, `profiles_public`).
- No client INSERT on `businesses`, `reward_ledger`, `check_ins`, `user_roles`,
  `audit_logs`, `moderation_actions` — these are written by Edge Functions /
  migration tooling only.
- **Guard triggers** (0015) block privileged column changes even on a row the
  caller may otherwise update: `profiles` (status, `coin_balance`, `is_verified`),
  `businesses` / `venues` (verification, featured, tier), `events` (featured),
  `guard_pro_verification` (verification_status may self-transition only
  `none|rejected -> pending`), plus hard append-only triggers on `reward_ledger`,
  `audit_logs`, `moderation_actions`. Gate: `is_privileged_writer()` — service
  role or admin. `is_privileged_writer()` keys on `current_user` and must stay
  `SECURITY INVOKER`.
- **Coins / rewards:** clients can never write `coin_balance` or ledger rows.
  Balance is derived. Rewards are server-controlled; do not invent reward
  mechanics.
- **Verification documents** are never public — signed URL via an admin-only
  function.
- **Never trust client-supplied** `user_id`, `owner_id`, `business_id`,
  `venue_id`, `role`, admin status, verification status, featured status,
  `coin_balance`, or any protected field. Server identity comes from the verified
  Supabase JWT.
- **Never expose** `SUPABASE_SERVICE_ROLE_KEY`, database credentials, or JWT
  secrets to the browser. Service-role access lives only in Edge Functions or
  `scripts/migration/`. This is checked by grep + a bundle scan every step.
- Preserve the existing role / ownership model. No privilege escalation paths.

**Business vs venue:** a venue is not a business. Preserve the distinction
between `businesses`, `venues`, `business_applications`, and `business_members`.

---

## 6. Base44 exit plan

Staged. Base44 stays until every domain is proven on Supabase in production.

| Stage | What |
| --- | --- |
| 0 | Foundation — schema, RLS, seam, tooling, **GitHub + CI**. |
| 1-2 | Migrate + stage each domain (auth, profiles, venues, events done). Fallback preserved. |
| 3 | Staging soak — all flags on Supabase in staging; exercise every flow. |
| 4 | Full reconciliation against live Base44 data. |
| 5 | Production cutover, **domain by domain, only with explicit approval** (see §8). |
| 6 | Confirm every domain on Supabase in production; freeze. |
| 7 | Remove Base44 code — `@base44/sdk`, `@base44/vite-plugin`, `src/api/base44Client.js`, `src/services/_base44.ts`, every `<domain>/base44.ts`, `functions/*.js`, `entities/*.json`, `base44/`. Collapse each `index.ts` onto the Supabase impl. |
| 8 | Retire the seam scaffolding — `_backend.ts` flag machinery, `supabasePlaceholder`, `VITE_BACKEND_*`, migration-only compat code. Keep `services/*` as the clean data layer. |
| 9 | Final production build + security audit — fresh `npm ci`, full gate, dependency + secret audit, deployment + rollback runbook. |

The final application must run with **none** of: `@base44/sdk`,
`@base44/vite-plugin`, `src/api/base44Client.js`, `src/services/_base44.ts`,
`services/*/base44.ts`, `functions/*.js`, `entities/*.json`, Base44 backend APIs,
Base44 storage/media URLs.

Do not perform Stage 7+ yet.

---

## 7. Testing requirements

Every migrated domain must have, and keep passing: **provider tests, migration
unit tests, migration integration tests, reconciliation tests, RLS/security
tests, and browser/staging verification.**

Existing tests must continue to pass. Do not delete a test because an
implementation changed; do not weaken a test to get green.

| Suite | Command | Backend |
| --- | --- | --- |
| Unit / business logic | `npm test` | none |
| RLS / policy probe | `npm run test:rls` | in-process Postgres (pglite) |
| Service type-check | `npm run typecheck:services` | none |
| Lint | `npm run lint` | none |
| Build | `npm run build` | none |
| Auth provider | `npm run test:auth` | local Supabase stack |
| Profiles | `npm run test:profiles` | local Supabase stack |
| Venues | `npm run test:venues` | local Supabase stack |
| Events | `npm run test:events` | local Supabase stack |
| Artists | `npm run test:artists` | local Supabase stack |
| Social (follows + reviews) | `npm run test:social` | local Supabase stack |
| Content (posts + comments + likes) | `npm run test:content` | local Supabase stack |
| Check-ins | `npm run test:checkins` | local stack + Edge Runtime |
| Rewards | `npm run test:rewards` | local Supabase stack |
| Storage | `npm run test:storage` | local stack (storage service) |
| Businesses (BusinessApplication) | `npm run test:businesses` | local stack + Edge Runtime |
| Verification | `npm run test:verification` | local stack + Edge Runtime |
| Bookings | `npm run test:bookings` | local Supabase stack |
| Subscriptions | `npm run test:subscriptions` | local Supabase stack |
| Promotions | `npm run test:promotions` | local Supabase stack |
| Tonight | `npm run test:tonight` | local stack + Edge Runtime |
| Edge Functions | `npm run test:functions` | local stack + Edge Runtime |
| Migration tooling | `npm run test:migration` | local Supabase stack |
| DB lint | `npx supabase db lint` | local Supabase stack |

Stack-backed suites auto-skip their integration blocks when the stack is down, so
they are safe to run without Docker — but **CI runs the whole gate on Linux with
the real stack** (`.github/workflows/ci.yml`), so nothing is actually skipped
there. CI needs no repository secrets: the local stack's keys are the public
Supabase demo keys, read from `supabase status`.

Local notes:

- `npx supabase db reset` before a browser-verification migration run — the
  integration suites create rows and do not clean up.
- Never leave a `.env.local` in place for `npm test` / `npm run build` — it leaks
  `VITE_BACKEND_*` into those runs.
- On Windows with Smart App Control enforcing, Rollup's native binary is blocked
  and `vitest` / `vite` fail; swap `node_modules/rollup` for `@rollup/wasm-node`.
  Linux (and CI) are unaffected.

---

## 8. Production cutover rules

> The batch-by-batch operational plan lives in
> [`docs/CUTOVER-RUNBOOK.md`](CUTOVER-RUNBOOK.md); the infrastructure it depends
> on (Vercel, the production Supabase project, GitHub CI/CD, the guarded
> production migration path) is specified in
> [`docs/PRODUCTION-SETUP.md`](PRODUCTION-SETUP.md), which also records the
> resolved cutover decisions. This section is the invariant policy those docs
> implement.

**No production cutover without explicit, per-domain approval.**

A domain may be switched to Supabase in production only when **all** hold:

- Its provider, Edge Functions, migration, and reconciliation are complete and
  committed.
- Its full test set passes, plus the whole regression gate.
- It has been verified in staging with `VITE_BACKEND_<domain>=supabase`.
- A reconciliation against **live** Base44 data shows no unexplained mismatch.
- Every domain it depends on is already on Supabase in production.
- Storage has moved first if the domain carries media.
- The user has explicitly approved that specific domain.

Cutover procedure:

1. Delta-sync the domain's data from live Base44, then reconcile.
2. Flip `VITE_BACKEND_<domain>=supabase` in the production build.
3. Monitor. Keep Base44 readable as the rollback target until the domain is
   confirmed healthy.
4. Rollback = flip the flag back and re-sync any deltas written to Supabase in
   the meantime.

Report after every phase: commit hash · files created · files changed · files
intentionally untouched · DB changes · provider changes · Edge Functions ·
migration results · reconciliation results · RLS/security results · browser
verification · complete test results · remaining issues · current backend flags ·
whether Base44 is still production · exact next recommended step. Do not silently
continue into the next phase.
