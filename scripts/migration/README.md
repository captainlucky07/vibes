# VIBES — Base44 → Supabase user migration (Phase 1 Step 5)

Staging-only tooling to recreate Base44 users in Supabase Auth **without moving
the rest of the app**. Base44 stays the live backend. Nothing here runs in the
browser; it is a Node CLI that uses the **service role** key (server-only).

```
scripts/migration/
  export-users.mjs        one-time export from Base44  → JSON
  migrate-users.mjs       dry-run / apply / reconcile  → Supabase (staging)  [Step 5: auth.users]
  migrate-profiles.mjs    dry-run / apply / reconcile  → Supabase (staging)  [Step 6: profiles]
  export-venues.mjs       one-time export from Base44  → JSON                [Step 7 / 22]
  migrate-venues.mjs      dry-run / apply / reconcile  → Supabase (staging)  [Step 7: venues]
  export-events.mjs       one-time export from Base44  → JSON                [Step 8 / 22]
  migrate-events.mjs      dry-run / apply / reconcile  → Supabase (staging)  [Step 8: events]
  export-artists.mjs      one-time export from Base44  → JSON                [Step 9 / 22]
  migrate-artists.mjs     dry-run / apply / reconcile  → Supabase (staging)  [Step 9: artists + event_artists]
  export-social.mjs       one-time export from Base44  → JSON                [Step 10 / 22]
  migrate-social.mjs      dry-run / apply / reconcile  → Supabase (staging)  [Step 10: follows + reviews]
  export-content.mjs      one-time export from Base44  → JSON                [Step 11 / 22]
  migrate-content.mjs     dry-run / apply / reconcile  → Supabase (staging)  [Step 11: posts + comments + likes]
  export-engagement.mjs   one-time export from Base44  → JSON                [Step 12 / 22]
  migrate-engagement.mjs  dry-run / apply / reconcile  → Supabase (staging)  [Step 12: check-ins (+ reward invariants)]
  migrate-storage.mjs     dry-run / apply / reconcile  → Supabase (staging)  [Step 13: media URLs → the `media` bucket]
  export-business-applications.mjs  one-time export from Base44 → JSON       [Step 14B]
  migrate-business-applications.mjs dry-run / apply / reconcile → Supabase (staging)  [Step 14B: BusinessApplication → businesses + business_applications]
  export-verification.mjs   one-time export from Base44 → JSON              [Step 14C]
  migrate-verification.mjs  dry-run / apply / reconcile → Supabase (staging) [Step 14C: VerificationDocument → verification_requests + verification_documents + private files]
  export-bookings.mjs       one-time export from Base44 → JSON              [Step 16]
  migrate-bookings.mjs      dry-run / apply / reconcile → Supabase (staging) [Step 16: Booking → bookings]
  export-subscriptions.mjs  one-time export from Base44 → JSON              [Step 17]
  migrate-subscriptions.mjs dry-run / apply / reconcile → Supabase (staging) [Step 17: SubscriptionPlan + BusinessSubscription]
  export-promotions.mjs     one-time export from Base44 → JSON              [Step 18]
  migrate-promotions.mjs    dry-run / apply / reconcile → Supabase (staging) [Step 18: PromotionProduct + Campaign]
  lib/
    mapping.mjs            PURE Base44→Supabase field mapping (fully unit-tested)
    config.mjs             env + the staging safety gate
    supabase-admin.mjs      service-role client; listAllAuthUsers / listAuthIdIndex
    migrate.mjs             idempotent per-user engine (Step 5)
    reconcile.mjs           post-migration checks (Step 5)
    profiles.mjs            profiles-only plan + engine (Step 6, reuses mapping.mjs)
    export-base44.mjs       shared exporter plumbing (Step 22): parseArgs / pullAll /
                            pick / summarize / assertNotProduction — used by the 6
                            Step-7..12 exporters (the older exporters inline it)
    reconcile-profiles.mjs   profiles field-level reconciliation (Step 6, read-only)
    venues.mjs              venues plan + engine (Step 7; synthesizes businesses + membership)
    reconcile-venues.mjs     venues field-level reconciliation (Step 7, read-only)
    events.mjs              events plan + engine (Step 8; resolves migrated venue ids)
    reconcile-events.mjs     events reconciliation (Step 8; compares instants, not strings)
    artists.mjs             artist/promoter/staff + event_artists plan + engines (Step 9)
    reconcile-artists.mjs    artists-domain field-level reconciliation (Step 9, read-only)
    follows.mjs             follows plan + engine (Step 10; polymorphic target_id → typed FK columns)
    reviews.mjs             reviews plan + engine (Step 10; text↔body, rating 1-5, one-per-author)
    reconcile-social.mjs     follows + reviews reconciliation (Step 10, read-only)
    posts.mjs               posts plan + engine (Step 11; type↔media_kind, media_url kept verbatim)
    comments.mjs            comments plan + engine (Step 11; text↔body, post FK resolved)
    likes.mjs               likes plan + engine (Step 11; composite PK (post_id,user_id))
    reconcile-content.mjs    posts + comments + likes reconciliation (Step 11, read-only)
    checkins.mjs             check-ins plan + engine (Step 12; facts only, no ledger row; daily-reward dedupe)
    reconcile-engagement.mjs  check-ins reconcile + read-only reward-ledger invariants (Step 12)
    storage.mjs             media-value classification + download→`media` bucket engine (Step 13)
    reconcile-storage.mjs    read-only: unmigrated URLs, dangling paths, orphan objects (Step 13)
    business-applications.mjs   BusinessApplication plan + engine (Step 14B; get-or-creates businesses + owner membership, preserves the Base44 UUID)
    reconcile-business-applications.mjs   read-only: preserved-id / field / one-open-app-per-business checks (Step 14B)
    verification.mjs            VerificationDocument plan + engine (Step 14C; resolves application→business subject, get-or-creates the request, fetches + re-homes the private file, preserves the Base44 UUID)
    reconcile-verification.mjs  read-only: preserved-id / subject / dangling-object / one-open-request checks (Step 14C)
    bookings.mjs               Booking plan + engine (Step 16; resolves venue/event/staff, date↔booking_date, created_by_id→customer_id, generates a missing reference, preserves the Base44 UUID)
    reconcile-bookings.mjs     read-only: preserved-id / venue / field / unique-reference checks (Step 16)
    subscriptions.mjs          plan upsert-by-code + BusinessSubscription plan + engine (Step 17; business_user_id → business_id, plan_code → plan_id, one per business)
    reconcile-subscriptions.mjs  read-only: catalog field-level + preserved-id / plan / field / one-per-business checks (Step 17)
    promotions.mjs             product upsert-by-code + Campaign plan + engine (Step 18; business_user_id → business_id, product_code → product_id, budget → budget_zar, drops post_id/music_preferences)
    reconcile-promotions.mjs   read-only: catalog field-level + preserved-id / business / product / venue / event / field checks (Step 18)
  __tests__/                npm run test:migration
```

---

## What gets migrated (and what does NOT)

| Migrated | Not migrated (later phases) |
|---|---|
| `auth.users` (via Admin API, **no password**) | passwords / password hashes — impossible; users set a new one |
| `profiles` row (fields below) | venues, events, posts, businesses, bookings, storage, … |
| one opening-balance `reward_ledger` row per positive balance | any other ledger history |
| `user_roles` **admin** grant — only with `--confirm-admins` | `moderator` and every other Base44 `role`/`roles` value |

### User mapping

| Base44 | Supabase | Notes |
|---|---|---|
| `id` (v4 UUID) | `auth.users.id` — **reused as-is** | GoTrue admin `createUser` accepts a custom id (verified). |
| `id` (not a UUID) | new GoTrue-assigned UUID | rare; `legacy_base44_id` still carries the original + it's listed in the run output and `mapping.json`. |
| `id` (always) | `auth.users.app_metadata.legacy_base44_id` | identity is never lost even when the id changes. |
| — | `auth.users.app_metadata.migration_version = "phase1-step5-v1"` | idempotency marker. |
| `email` | `auth.users.email` (lower-cased, trimmed) | the natural key. Duplicate emails **abort** the run. |
| email-confirmed state | `email_confirm` on create | read from `email_confirmed` / `email_verified` / `verified` if the export has a boolean; **otherwise assumed confirmed** (Base44 accounts are OTP-verified — blueprint §6). Verify against a real export before production. |
| `display_name` \|\| `full_name` \|\| email local-part | `profiles.display_name` | `display_name` is `NOT NULL`. |
| `username`, `phone`, `date_of_birth`, `city`, `bio` | same columns | |
| `avatar_url` | `profiles.avatar_path` | value stays a URL until storage migration; `services/auth.getCurrentUser` re-exposes it as `user.avatar_url` so the app is unchanged. |
| `music_tastes`, `nightlife_interests` | same `text[]` columns | |
| `budget_preference`, `lat`, `lng`, `is_verified`, `verification_type`, `deactivation_reason` | same columns | |
| `status` | `profiles.status` | invalid value → `active`. |
| `primary_role` | `profiles.primary_role` | `'admin'` → `'user'` (the CHECK constraint has no `admin`); admin-ness goes to `user_roles`. Unknown value → `'user'`. |
| `role` / `roles` containing `admin` | `user_roles(user_id, 'admin')` | **only** when `--confirm-admins` is passed (blueprint §9: "after manual confirm"). Otherwise imported as a normal user and listed in the pre-flight. |
| `coin_balance` (> 0) | one `reward_ledger` row + `profiles.coin_balance` | `reason='adjustment'`, `ref_type='migration:opening_balance'`, `ref_id=<legacy uuid>`, `delta=balance`, `balance_after=balance`. The ledger is the source of truth; `profiles.coin_balance` mirrors it. |
| `coin_balance` (0 / negative / non-numeric) | nothing | no ledger row, `coin_balance` stays `0`. |

### `handle_new_user` and duplicate profiles

Migration 0004's `on_auth_user_created` trigger fires on every `admin.createUser`
and inserts a bare `profiles` row `ON CONFLICT (id) DO NOTHING`. The migration
therefore **UPDATEs** that row — it never INSERTs a profile, so a second run
cannot create a duplicate.

---

## Idempotency

Re-running is safe. The engine keys off two independent guards:

1. **`app_metadata.migration_version`** — a user that already carries the marker
   is `skipped(already-migrated)`: no auth change, no profile change, no coins.
   A user that exists (by email) *without* the marker is `resumed` (profile +
   coins + marker finished).
2. **`reward_ledger.ref_type = 'migration:opening_balance'`** — the opening row
   is only inserted when none exists for that user. `reward_ledger` is
   append-only (RLS + trigger), so this can only ever add, never double.

Verified: two consecutive `--apply` runs leave `auth.users`, `profiles`,
`reward_ledger` and `coin_balance` unchanged after the first.

---

## Staging procedure

### 0. Prerequisites

- The Supabase **staging** project exists and migrations `0001–0019` are pushed
  (`supabase link --project-ref <ref>` → `supabase db push`), or a local stack
  (`npx supabase start`).
- You have the staging **service role** key and URL. Keep them in your shell env
  or a local `.env.migration` (git-ignored) — never commit them, never a `VITE_`.

### 1. Export from Base44 (once)

```bash
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
  node scripts/migration/export-users.mjs --out staging-users.json
```

Open `staging-users.json` and eyeball it. It contains no passwords.

### 2. Dry run

```bash
MIGRATION_TARGET=staging \
SUPABASE_URL=https://<ref>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<staging service role key> \
  node scripts/migration/migrate-users.mjs --file staging-users.json
```

Reports: Base44 count, expected Supabase count, invalid/missing emails, users
needing a generated UUID, duplicate emails, admin users, total opening coins,
and how many auth users already exist. **Nothing is written.**

Resolve anything flagged. Duplicate emails or an unsafe discrepancy will
**abort** `--apply`.

### 3. Apply

```bash
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-users.mjs --file staging-users.json --apply [--confirm-admins]
```

Prints per-action tallies, notes (e.g. generated UUIDs), then the
**reconciliation table** — every check must be `PASS` or the process exits 1.

### 4. Send the "set your new password" links

Each migrated user has no usable password. Generate recovery links (no SMTP
needed) and distribute them via your comms channel, or run a batch
`resetPasswordForEmail`:

```bash
# one link:
node --input-type=module -e '
  import { createClient } from "@supabase/supabase-js";
  const a = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false }});
  const { data } = await a.auth.admin.generateLink({ type: "recovery", email: "user@example.com",
    options: { redirectTo: "https://<staging-app>/set-new-password" }});
  console.log(data.properties.action_link);
'
```

The link lands on **`/set-new-password`**, which:
consumes the recovery token → shows the migration explanation → user picks a
password → `services/auth.resetPassword` → dropped into the authenticated app.
Subsequent logins use Supabase Auth. No password is ever displayed or logged.

### 5. Re-run if needed

Safe. Already-migrated users are skipped.

---

## Step 6 — Profiles domain (staging read cutover)

Step 5's engine already writes the full `profiles` row as part of user
migration. `migrate-profiles.mjs` is the **profiles-only, re-runnable** path on
top of that — it is what you run when the Profiles domain moves to Supabase
staging (`VITE_BACKEND_profiles=supabase`), and after any later re-export.

It **requires Step 5 to have run first** (the `auth.users` rows must exist). It:

- resolves each user to the **existing** migrated `auth.users` id (by email) —
  never creates an auth user, never creates a `profiles` row
- transforms **only** the Profiles-domain columns (the descriptive fields —
  `coin_balance` is left to Step 5 / the rewards domain)
- writes only the columns that actually drifted; a clean re-run writes nothing
- grants `user_roles.admin` only with `--confirm-admins` (same gate as Step 5)
- ends with a **read-only field-level reconciliation** (display name, status,
  city, avatar, verification, deactivation, every other profile field, role) —
  every unexplained mismatch is printed; nothing is silently corrected

```bash
# dry run
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-profiles.mjs --file staging-users.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-profiles.mjs --file staging-users.json --apply [--confirm-admins]
```

### Self-service profile edits — Edge Functions (Step 6b)

`profiles` UPDATE is `is_admin()`-only by design (RLS 0017 + the `guard_profiles`
trigger), exactly like the Base44 `updateMyProfile` / `deactivateMyAccount`
functions. A normal user's self-edit / self-deactivation therefore runs
server-side in **`supabase/functions/updateMyProfile`** and
**`supabase/functions/deactivateMyAccount`** (Phase 1 Step 6b): they verify the
caller from the bearer token, re-apply the exact Base44 field whitelist, and
write via the service role to the caller's own row only. The
`services/profiles` Supabase provider invokes these; it never UPDATEs
`public.profiles` directly for a self-edit. Deploy with `supabase functions
deploy updateMyProfile deactivateMyAccount` against the linked project.
`listUsers` and `adminSetUserStatus` remain direct admin-session reads/writes.

---

## Step 7 — Venues domain (staging read cutover)

Base44 model: a `Venue` has an `owner_id` (a user). Supabase model:
`venues.business_id` → `business_members` → user. `migrate-venues.mjs`, running
as the service role, lands `public.venues` **and** the minimal synthesized
`businesses` + `business_members` a venue needs (`public.businesses` has no
client INSERT; `venues.business_id` is NOT NULL). Nothing else about the
businesses domain is migrated.

```bash
# export (Base44 `Venue` → JSON array; run once, eyeball)
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> \
  node scripts/migration/export-venues.mjs --out staging-venues.json

# dry run (pre-flight only — reconcile always shows FAIL until --apply)
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-venues.mjs --file staging-venues.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-venues.mjs --file staging-venues.json --apply
```

- Prereq: Step 5 has migrated the venue **owners** into `auth.users`. An
  unresolved owner → the venue is `skipped(owner-unresolved)` and reported.
- Owner → business: ONE synthesized `businesses` row per owner ("one business →
  many venues"); the owner is a `business_owner` member. An existing owner
  business is reused.
- Base44 venue ids are v4 UUIDs → preserved as `venues.id`. A non-UUID id is
  generated and the remap reported (keyed on `(business, name)` for idempotency).
- Value-idempotent. Reconciles: counts, ids, names, type, location, media,
  server-controlled status (`verified`/`featured`/`tier`), counters, jsonb
  fields, and the business-owner relationship.

### Venue writes

- `listVenues` / `getVenue` → direct Supabase reads (`venues_select using
  (true)` — public). `listVenues({ where: { owner_id } })` is translated to
  "venues of businesses this user is a member of".
- `updateVenue` → direct RLS'd UPDATE. `venues_update` = `owns_venue(id) or
  is_admin()` (0017); `guard_venues` (0015) blocks `verified` /
  `verification_type` / `featured` / `subscription_tier` / `business_id` for a
  non-privileged writer. The provider maps field names and forwards; the DB is
  the boundary (admin tooling can set `verified`/`featured`, an owner cannot).
- `createVenue` → the **`createVenue` Edge Function** (see
  `supabase/functions/README.md`) — `public.businesses` has no client INSERT.

---

## Step 8 — Events domain (staging read cutover)

Migrates the Base44 venue `Event` into `public.events`. `migrate-events.mjs`
resolves each event's Base44 `venue_id` to the already-migrated Supabase venue
(Step 7 preserved venue UUIDs) and `promoter_id` to the Step-5 auth id.

```bash
# export (Base44 `Event` → JSON array; CommunityEvent stays on Base44)
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> \
  node scripts/migration/export-events.mjs --out staging-events.json

MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-events.mjs --file staging-events.json [--apply]
```

- **Never creates a venue.** An event whose venue did not migrate is
  `skipped(venue-unresolved)`, reported, and NOT created — migrate the venue
  (Step 7) and re-run. A skipped event is a warning, not a reconcile failure;
  a *created* event must match exactly.
- Base44 event ids are v4 UUIDs → preserved as `events.id`.
- **Date/time**: `start_time`/`end_time` are ISO instants with offset → written
  straight into `timestamptz` (absolute instant, no conversion). Reconciliation
  compares `Date.parse()` ms, so an equivalent ISO representation is not a false
  positive but a real time shift is caught. `kind = 'venue'` for all migrated
  events.
- **`created_at`**: the original Base44 `created_date` is preserved on INSERT
  (`tonight.js` `freshnessBoost` boosts events created in the last 24 h — migrated
  events must not all look "new"). Only set on INSERT; a drift on an existing row
  is reported, never overwritten. `updated_at` is trigger-managed (left to
  default).
- **`publication_status`**: normalised; a legacy `status:'cancelled'` (Base44
  `Event.status`, which has no Supabase column) is preserved by forcing
  `publication_status = 'cancelled'`. Missing / unknown → `'published'` (Base44's
  default).
- **`featured`** is carried faithfully (service role bypasses `guard_events`).
- Value-idempotent. Reconciles: title, time (by instant), `created_at` (by
  instant), publication status, featured, media, ticketing, counters, other
  fields, the venue relationship and the promoter link.

### NOT migrated by Step 8 (updated by Step 9)

- **`event_artists`** — MIGRATED IN STEP 9 (see below). `events/supabase.ts` now
  queries `public.event_artists` natively; `respondEventArtist` goes through the
  Edge Function.
- **`CommunityEvent`** — Base44 `CommunityEvent` carries `event_type`,
  `privacy`, `rules`, `lat`, `lng` and a moderation `status`
  (active|flagged|removed) with **no `public.events` column**. Merging it into
  `events(kind='community')` would silently drop those and break
  `CommunityEvents.jsx`. Delegated to `./base44`; a follow-up step must decide
  the schema (extend `events`, or a `community_events` table).

### Event writes

- `listEvents` / `getEvent` → direct Supabase reads. `events_select` (0017)
  hides non-published events from everyone except the venue owner / promoter /
  host / moderator — the client never filters drafts. `listEvents` embeds
  `venues(name)` for the denormalised `venue_name`.
- `createEvent` / `updateEvent` → direct RLS'd write. `events_insert` /
  `events_update` (venue owner / self-as-promoter / self-as-host / moderator);
  `guard_events` (0015) blocks `featured` for a non-privileged writer (admin
  tooling passes). `venue_id` reassignment is rejected by the `with check`
  clause. No Edge Function is needed.

---

## Step 9 — Artists domain (staging read cutover)

`export-artists.mjs --out staging-artists.json` (Base44 `Artist` /
`PromoterProfile` / `StaffProfile` / `EventArtist`), then
`migrate-artists.mjs --file <artists.json> [--apply]`. The export file is a JSON
object with any of `{ artists, promoters, staff, eventArtists }` array keys.
Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events).

- **Artist / PromoterProfile / StaffProfile** → `public.artists` /
  `public.promoter_profiles` / `public.staff_profiles`. `user_id` resolves to
  the Step-5 auth id; an unresolved user → `skipped(user-unresolved)`, never a
  fabricated profile. `unique(user_id)` is enforced by processing newest-first
  and skipping later rows per user (`skipped(duplicate-user)`, reported).
- **StaffProfile.venue_id** resolves to a migrated venue (Step 7). An unresolved
  venue → the staff row still migrates with `venue_id` null and any
  `pending`/`approved` association downgraded to `none` (loudly noted) — never a
  fabricated venue. `approved_by` resolves via the auth-id index (null + note if
  not).
- **EventArtist** → `public.event_artists`. `event_id` (Step 8) and `artist_id`
  (this step) must both resolve, else `skipped(event-unresolved)` /
  `skipped(artist-unresolved)`. `unique(event_id, artist_id)` enforced like the
  profiles. `requested_by` resolves via the auth-id index.
- IDs: the Base44 UUID is preserved as the PK. `created_date` → `created_at`
  preserved on INSERT; `staff_profiles.approved_at` preserved. Drift on an
  existing row is reported, never overwritten.
- Reconciliation (`reconcile-artists.mjs`, read-only) compares every owned
  column, the `user_id` / `venue_id` / `event_id`+`artist_id` relationships, and
  the timestamps by instant. `skipped` rows are reported but do not fail it.

### Schema gaps carried as compatibility mappings (no schema change — Step 9 audit)

| Base44 field | Handling |
| --- | --- |
| `Artist.verification_type` | no `public.artists` column — dropped + noted |
| `Artist.account_status` | `'suspended'` folds into `verification_status` |
| `Artist.verified` / staff `verified` | derived on read (`verification_status === 'verified'`) |
| `PromoterProfile.photo_url` | **no column** — dropped + noted. The PromoterDashboard photo uploader will not persist under Supabase. Decision pending: add `promoter_profiles.photo_path`. |
| `EventArtist.role` | no column; `public.ea_billing` enum instead. The app only ever sends `'performer'` (never displayed) → `billing` takes its `'support'` default; a real billing word is kept. |
| staff association ⇒ `verification_status='verified'` | the Base44 coupling is **preserved** by `respondStaffAssociation` (the admin UI has no separate staff-identity-verification action). Decouple as a follow-up. |
| `guard_pro_verification` / `guard_staff_assoc` are BEFORE UPDATE only | a direct INSERT with a privileged status is not DB-blocked (true on Base44 too). The Step 9 providers never forward `verification_status` / `association_status` on CREATE. Follow-up: add BEFORE INSERT guards (schema change — flagged, not done). |

### Artist writes

- `listArtists` / `getArtist` / `listPromoterProfiles` / `listStaffProfiles` →
  direct Supabase reads (`*_select` is `using(true)`). Staff list embeds
  `venues(name)` for `venue_name`.
- `createArtist` / `updateArtist` (+ promoter / staff) → direct RLS'd write.
  `*_insert` requires `user_id = auth.uid()` (the provider stamps it from the
  verified session); `*_update` is `user_id = auth.uid() OR is_admin()`;
  `guard_pro_verification` enforces the `none|rejected → pending` self-transition
  (an admin / the service role sets any value). No Edge Function.
- **`respondEventArtist`** Edge Function (`{ event_artist_id, action:
  'confirm'|'decline' }`) — the artist is not `event_artists.requested_by`, so
  RLS blocks a direct write. Verifies the caller owns the referenced artist (or
  is admin), then sets `status` + `responded_at`.
- **`respondStaffAssociation`** Edge Function (`{ staff_profile_id, action:
  'approve'|'reject' }`) — `guard_staff_assoc` blocks the approval fields for a
  non-privileged writer. Verifies the caller is admin OR a `business_owner`
  member of the business that owns the venue (the Supabase equivalent of Base44's
  `venue.owner_id === caller`), then sets `association_status` / `approved_by` /
  `approved_at` (+ `verification_status='verified'` on approve — see the gap
  table).

---

## Step 10 — Follows + Reviews domains (staging read cutover)

`export-social.mjs --out staging-social.json` (Base44 `Follow` / `Review`), then
`migrate-social.mjs --file <social.json> [--apply]`. The export file is a JSON
object: `{ "follows": [...], "reviews": [...] }`. Prereqs: Steps 5, 7, 8, 9.
**No Edge Function** — the direct RLS'd providers are sufficient.

### Follows → `public.follows`

- Base44 `Follow` has an untyped `target_id`; `public.follows` (0009) replaces it
  with four real FK columns (`venue_id` / `artist_id` / `event_id` /
  `target_user_id`), a `CHECK` that exactly one is set for the `target_type`, and
  a `target_id` column `generated always as (coalesce(...)) stored`.
- `mapFollowRow` picks the typed column from `target_type`. The engine resolves
  `follower_id` via `listAuthIdIndex` and `target_id` against the migrated set
  for its type — `venue` / `event` (`loadVenueIds` / `loadEventIds`), `artist`
  (`loadArtistIds`), `user` (`listAuthIdIndex`). Unresolved follower or target →
  `skipped(follower-unresolved)` / `skipped(target-unresolved)`, reported, never
  fabricated.
- `unique(follower_id, target_type, target_id)` → newest-first, first kept, rest
  `skipped(duplicate-follow)`.
- INSERT sets `{ id?, follower_id, target_type, <typed col>, created_at? }` —
  `target_id` is generated, never written. A follow row is immutable → a re-run
  is `unchanged`.

### Reviews → `public.reviews`

- `user_id` -> `author_id`, `text` -> `body`; `user_name` is **dropped** (no
  column — `reviews/supabase.ts` derives it from `profiles.display_name` on read).
- `rating` must be an **integer 1-5**; anything else (fractional, 0, 6, NaN) is
  `unmappable: bad-rating` — **never** silently rounded or clamped.
- `author_id` / `venue_id` resolve against migrated ids; unresolved → skipped +
  reported.
- `unique(venue_id, author_id) where deleted_at is null` → newest-first, first
  kept, rest `skipped(duplicate-review)`.
- IDs + `created_at` preserved on INSERT; `updated_at` trigger-managed; drift on
  an existing row reported, never overwritten.

### Reconciliation (`reconcile-social.mjs`, read-only)

- **follows:** `follower_id`, `target_type`, resolved `target_id`, `created_at`
  (by instant); asserts the correct typed column is set and the others are null.
- **reviews:** `rating`, `body`, `status`, `venue_id`, `author_id`, `created_at`
  (by instant). `user_name` is **not** compared (derived).
- Skipped / unmappable / unresolved rows are reported but do NOT fail
  reconciliation — a row that WAS created must match exactly.

### Schema gaps carried (no schema change — Step 10 audit)

| Base44 field | Handling |
| --- | --- |
| `Review.text` | maps to `reviews.body` (both directions) |
| `Review.user_name` | no column — derived from `profiles.display_name` on read |
| `venues/artists.follower_count` | **static snapshot**, not `count(follows)`. Left exactly as-is. Live counts would need a `follows` trigger + backfill = a future, separately-approved change. |
| Base44 allows duplicate follows / reviews | Supabase `unique(...)` is stricter; migration dedupes; providers are idempotent / return a clean message |

### Follow / Review writes

- `listFollows` / `listReviews` -> direct Supabase reads. `follows_select` /
  `reviews_select` (`status='active' OR author OR moderator` for reviews) are the
  gate. Reviews embed `profiles(display_name)`.
- `createFollow` / `deleteFollows` / `createReview` -> direct RLS'd writes;
  `follower_id` / `author_id` stamped from the verified session (a client value
  is ignored). No Edge Function.

---

## Step 11 — Posts + Comments + Likes domains (staging read cutover)

`export-content.mjs --out staging-content.json` (Base44 `Post` / `Comment` /
`Like`), then `migrate-content.mjs --file <content.json> [--apply]`. The export
file is a JSON object: `{ "posts": [...], "comments": [...], "likes": [...] }`.
Prereqs: Steps 5, 7, 8. Order: posts -> comments (needs posts) -> likes (needs
posts). **No Edge Function.** Likes are part of the `posts` domain seam.

### Posts -> `public.posts`

- `user_id` -> `author_id` (resolved via the auth-id index; unresolved ->
  `skipped(author-unresolved)`).
- `user_name` -> `author_name`, `user_avatar` -> `author_avatar` (real columns).
- `type` (photo|video|checkin) -> `media_kind` (photo|video|none): checkin->none.
- **`media_url` -> `media_path` VERBATIM** — a Base44 CDN URL. Step 11 does NOT
  migrate storage; these URLs are never rewritten.
- `venue_id` / `event_id` resolved against migrated ids; unresolved -> null + a
  loud note (the FK is `on delete set null` — a post without its venue is still
  valid). NEVER a fabricated venue/event.
- `venue_name` / `event_name` dropped (no columns — derived on read).
- `likes_count` / `comments_count` migrated as a STATIC snapshot.
- id + `created_date` -> `created_at` preserved on INSERT; drift reported.

### Comments -> `public.comments`

- `user_id` -> `author_id`, `text` -> `body`; `user_name` / `user_avatar`
  dropped (no columns — derived on read).
- `post_id` resolved against migrated posts; unresolved ->
  `skipped(post-unresolved)`, reported, never fabricated.

### Likes -> `public.likes`

- PK is the composite `(post_id, user_id)` — no `id` column. The Base44
  `Like.id` is dropped.
- `user_id` / `post_id` resolved; unresolved -> skipped + reported.
- Dedupe on `(post_id, user_id)`: newest kept, rest `skipped(duplicate-like)`.
- A like either exists or does not -> a re-run is `unchanged`.

### Reconciliation (`reconcile-content.mjs`, read-only)

- **posts:** every owned column + `author_id` / `venue_id` / `event_id` +
  `created_at` (by instant). An unresolved source venue/event -> `venue_id` /
  `event_id` null is `info`, not `error`.
- **comments:** `body` / `status` + `post_id` / `author_id` + `created_at`.
- **likes:** existence + `created_at`.
- `user_name` / `venue_name` / `event_name` are NOT compared (derived).
  Skipped / unmappable rows are reported, not failures.

### Follow / like writes (provider)

- `listPosts` / `listComments` -> direct reads (embeds: `profiles_public!author_id`,
  `venues(name)`, `events(title)`).
- `createPost` / `updatePost` / `createComment` -> direct RLS'd writes;
  `author_id` stamped from the session. `updatePost` throws "not permitted" for
  a non-owner non-moderator (venue-owner moderation of a customer's post is not
  covered — the same as Base44).
- `createLike` / `deleteLikes` -> direct RLS'd; `user_id` from the session; a
  repeat like is idempotent (`(post_id, user_id)` PK).

---

## Step 12 — Check-ins + Rewards domains (staging read cutover)

`export-engagement.mjs --out staging-engagement.json` (Base44 `CheckIn` /
`RewardTransaction`), then `migrate-engagement.mjs --file <engagement.json>
[--apply]`. The export file is a JSON object:
`{ "checkIns": [...], "rewards": [...] }`. Prereqs: Steps 5, 7, 8.

### Check-ins → `public.check_ins` (facts only)

- `user_id` → the Step-5 auth id; unresolved → `skipped(user-unresolved)`, never
  a fabricated user.
- `venue_id` → a migrated venue. `check_ins.venue_id` is `NOT NULL` with
  `ON DELETE RESTRICT`, so an unresolved venue → `skipped(venue-unresolved)`,
  reported, NEVER a fabricated venue.
- `event_id` → a migrated event; unresolved → `event_id` null + a note
  (`ON DELETE SET NULL`).
- `user_name` / `venue_name` (denormalised columns) and `verified` / `method` /
  `lat` / `lng` carried; unknown `method` → `manual`; out-of-range `lat`/`lng`
  → null.
- `coins_awarded` is carried as a **historical number**. It does **not** create a
  `reward_ledger` row — Step 5 already migrated the full balance as the opening
  ledger entry, so a new row would double-count.
- `checkin_local_day` is filled by a `BEFORE INSERT` trigger from the venue
  timezone — never set by the tool.
- The `check_ins_one_reward_per_day` partial unique index is respected: a second
  reward-bearing check-in for the same `(user, venue, local-day)` is re-inserted
  with `coins_awarded = 0` + a note (the coins are already in the opening
  balance). **This zeroing is sticky** — a re-run never bumps it back up.
- id (v4 UUID) + `created_date` → `created_at` preserved on INSERT; drift on an
  existing row is reported, never overwritten.

### Rewards → NOT migrated (read-only invariant checks only)

Step 5 loaded each user's full coin balance as one `reward_ledger` row
(`reason='adjustment'`, `ref_type='migration:opening_balance'`). Migrating Base44
`RewardTransaction` history would double-count. The `rewards` array in the export
is used **only** by `reconcile-engagement.mjs` to assert:

- `profiles.coin_balance == sum(reward_ledger.delta)` (mirror invariant)
- `latest reward_ledger.balance_after == profiles.coin_balance` (snapshot)
- opening-balance `delta == sum(base44 RewardTransaction deltas)` for that user
  (history invariant; `info` severity when the export has no rows)

Any mismatch is **reported, never repaired** — the tool does not write to
`reward_ledger` or `profiles.coin_balance` at all.

### Check-in / reward writes (provider)

- `listCheckIns` → direct Supabase read (`check_ins_select using (true)`; the row
  carries `user_name` / `venue_name`). `listRewardTransactions` → direct read of
  `reward_ledger` (`user_id = auth.uid() OR is_admin()`), synthesising a display
  label from the `reward_reason` enum + `ref_type`.
- `checkIn()` → the **`awardCheckInCoins` Edge Function** — `check_ins` has no
  client INSERT policy and the check-in + ledger write must be one server
  operation. The browser is never trusted to request a coin amount.
- **No client write path** to `check_ins`, `reward_ledger`, or
  `profiles.coin_balance` exists or was added.

```bash
# dry run (pre-flight + invariants; reconcile shows check-ins FAIL until --apply)
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-engagement.mjs --file staging-engagement.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-engagement.mjs --file staging-engagement.json --apply
```

---

## Step 13 — Storage (media) migration (staging only)

`migrate-storage.mjs [--apply] [--table <name>] [--limit N]`. **No export file** —
the source is the Supabase staging DB itself (Steps 7–12 copied Base44/Wix CDN
URLs verbatim into `*_path` / `photos[]` / `media_path` / `author_avatar`).

- Downloads every `media.base44.com` / `static.wixstatic.com` URL, uploads the
  bytes to the **`media`** bucket, rewrites the column to
  `media/{domain}/{entity_id}/{uuid}.{ext}`.
- **Never nulls a value.** Already-a-path → skipped (idempotent). External
  (non-Base44) URL → left as-is + noted. 404 / network error → left as-is +
  `unreachable`. Soft-deleted row → skipped.
- `photos[]` migrates element-by-element; a failed element keeps its URL, order
  is preserved.
- `MIGRATION_TARGET ∈ {local,staging}` gate — no production path.
- `reconcile-storage.mjs` (read-only): a Storage path whose object is missing →
  `dangling` (hard fail); a value still on a Base44 host → `unmigrated` (info,
  more to do); `--orphans` walks the bucket for unreferenced objects.
- **Verification documents are NOT touched** — deferred to the verification step
  (the private bucket + `viewVerificationDoc` function exist as of Step 13).

```bash
# dry run
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-storage.mjs

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-storage.mjs --apply
```

The domain providers translate on read/write (`src/services/storage/supabase.ts`
`toPublicUrl` / `toStoragePath`), so a legacy CDN URL keeps rendering until it is
migrated.

---

## Step 14B — Businesses + Business Applications migration (staging only)

`export-business-applications.mjs` (one-time Base44 pull, mirrors
`export-users.mjs`) → `staging-business-applications.json`, then
`migrate-business-applications.mjs --file staging-business-applications.json
[--apply] [--limit N] [--reviewer-id <uuid>]`.

One Base44 `BusinessApplication` maps onto **two** Supabase rows:

- `public.businesses` (+ a `business_members` `business_owner` row for the
  resolved owner) — **get-or-created**, reusing the business Step 7 / `createVenue`
  already synthesised for that owner. `legal_name` / `business_type` are gap-filled
  only when the stored value is still the bootstrap default (D5).
- `public.business_applications` — the Base44 `id` (v4 UUID) is **reused as-is**
  as the PK (no `legacy_application_id` column). `status` and `liquor_license`
  carry over 1:1; `admin_feedback` too. The ~10 write-only Base44 fields
  (`address`, `website`, `social_links`, `representative_name`, `license_number`,
  `category`, `cover_url`, `photos`, `owner_name`, `representative_id`) are
  **dropped** — no live consumer (D2). `city` is not stored; the provider derives
  it from the linked venue on read.
- `reviewed_by: 'admin'` → `reviewer_id` = the run's resolved admin UUID
  (`--reviewer-id`, else the first `user_roles` admin). The literal `'admin'` is
  never persisted (D4).

- **One open application per business.** A second non-terminal application for a
  business that already has one is `skipped(duplicate-open)`, never a second row
  (matches `business_applications_open_uniq`). An owner that can't be resolved is
  `skipped(owner-unresolved)`.
- `MIGRATION_TARGET ∈ {local,staging}` gate — no production path.
- `reconcile-business-applications.mjs` (read-only): preserved-id, field-level,
  `created_at`, one-open-app-per-business, and owner-membership checks. A
  preserved-UUID plan that isn't in the DB but whose business already has an open
  app is `deduplicatedOpen` (info, not a failure).

```bash
# dry run (reconcile shows business_applications FAIL until --apply)
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-business-applications.mjs --file staging-business-applications.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-business-applications.mjs --file staging-business-applications.json --apply
```

The `businesses` provider (`src/services/businesses/supabase.ts`) stays behind
`VITE_BACKEND_businesses` (unset in production). `createBusinessApplication` runs
as an Edge Function that authenticates the caller and get-or-creates their
business — the browser never INSERTs `businesses`.

---

## Step 14C — Verification documents migration (staging only)

`export-verification.mjs` (one-time Base44 pull) → `staging-verification.json`,
then `migrate-verification.mjs --file staging-verification.json [--apply]
[--limit N]`.

One Base44 `VerificationDocument` → a `verification_documents` row hanging off
**one open `verification_requests` row per business**:

- the Base44 `application_id` (a preserved `business_applications.id`, Step 14B)
  → `business_id` → the request's `subject_type='business'` / `subject_id`. The
  request also records `application_id` (migration **0019**).
- the doc's owner must be a member of that business — else `skipped(owner-not-member)`;
  an unresolved owner / application → `skipped(owner|application-unresolved)`.
- the Base44 `VerificationDocument.id` (a v4 UUID) is **reused as-is** as the PK.
- the **private** Base44 file is fetched with a short-lived signed URL
  (`@base44/sdk` `asServiceRole.integrations.Core.CreateFileSignedUrl`, so
  `--apply` needs `BASE44_APP_ID` + `BASE44_ADMIN_TOKEN`) and re-homed to
  `verification/{uploaded_by}/{uuid}.{ext}`. A failed download leaves the source
  untouched and creates **no** row (`skipped(download-failed)`) — never a
  dangling document.
- `MIGRATION_TARGET ∈ {local,staging}` gate. Idempotent (preserved id → match).
- `reconcile-verification.mjs` (read-only): preserved-id, subject (`request.subject_id`
  must be the business), storage folder = `uploaded_by`, the Storage object must
  exist, field-level, and one-open-request-per-business. `--orphans` also walks
  the `verification` bucket for objects no document references (info only). A
  dry-run never fetches or writes.

```bash
# dry run (no writes, no Base44 calls)
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-verification.mjs --file staging-verification.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  BASE44_APP_ID=… BASE44_ADMIN_TOKEN=… \
  node scripts/migration/migrate-verification.mjs --file staging-verification.json --apply

# reconcile + scan the bucket for orphaned objects
… node scripts/migration/migrate-verification.mjs --file staging-verification.json --orphans
```

The `verification` provider stays behind `VITE_BACKEND_verification` (unset in
production); it needs `storage` + `businesses` on Supabase too.
`createVerificationDocument` runs as the `submitVerificationDocument` Edge
Function.

---

## Step 16 — Bookings migration (staging only)

`export-bookings.mjs` (Base44 admin token → `staging-bookings.json`), then
`migrate-bookings.mjs --file staging-bookings.json [--apply] [--limit N]`.

One Base44 `Booking` → one `public.bookings` row (0011), close to 1:1:

- the Base44 `Booking.id` (v4 UUID) is **reused** as `bookings.id`.
- `venue_id` resolves against migrated venues — NOT NULL + `on delete restrict`,
  so an unresolved venue is `skipped(venue-unresolved)`, never fabricated.
- `date` → `booking_date` (NOT NULL — a missing date is `skipped(missing-date)`);
  `time` → `booking_time` (canonical `HH:MM:SS`).
- `event_id` / `preferred_staff_id` → migrated row or null + note (`set null`).
- `created_by_id` → `customer_id` (null if unresolved) — mirrors Base44's
  `created_by_id` read grant onto `bookings_select`'s `customer_id = auth.uid()`.
- `venue_name` / `event_name` / `venue_owner_id` are **dropped** (no column, no
  consumer; the provider re-derives the names via embeds).
- `reference` (NOT NULL, unique): a `VB-MIG-…` reference fills a missing one; a
  unique collision on apply regenerates and retries.
- `MIGRATION_TARGET ∈ {local,staging}` gate. Idempotent (preserved id → match).
- `reconcile-bookings.mjs` (read-only): preserved-id, venue, field-level, and
  **`reference` uniqueness across all bookings** (a hard failure).

```bash
# dry run
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-bookings.mjs --file staging-bookings.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-bookings.mjs --file staging-bookings.json --apply
```

The `bookings` provider stays behind `VITE_BACKEND_bookings` (unset in
production); it needs `venues` on Supabase. No Edge Function — the venue owner's
create path is `owns_venue(venue_id)`.

---

## Step 17 — Subscriptions migration (staging only)

`export-subscriptions.mjs` (Base44 admin token → `staging-subscriptions.json`,
shape `{ plans, subscriptions }`), then `migrate-subscriptions.mjs --file
staging-subscriptions.json [--apply] [--limit N]`.

- **`SubscriptionPlan` → `subscription_plans`**: upsert keyed on `code` (unique).
  A fresh insert preserves the Base44 id (v4 UUID); an existing row (matched on
  `code`, the seed's plans included) keeps its id and only drifting fields update.
- **`BusinessSubscription` → `business_subscriptions`**:
  - `business_user_id` → Step-5 auth id → the owner's `business_owner` business
    (`business_members`). Unresolved user → `skipped(user-unresolved)`; resolved
    user with NO owned business → `skipped(no-business)` (run Step 7 / 14B first —
    never fabricated).
  - `plan_code` → the migrated catalog row (`plan_id` is NOT NULL + restrict);
    unknown → `skipped(plan-unresolved)`.
  - the Base44 `BusinessSubscription.id` (v4 UUID) is reused.
  - `venue_id` / `venue_name` are **dropped** (no column, no consumer).
  - **one subscription per business** — newest-first, later rows →
    `skipped(superseded)`.
- `MIGRATION_TARGET ∈ {local,staging}` gate. Idempotent (timestamptz compared by
  instant, `billing_history` by value). `reconcile-subscriptions.mjs` (read-only):
  catalog field-level by `code`; subs preserved-id / plan-by-code / field-level /
  one-per-business.

```bash
# dry run (reconcile shows plans FAIL until --apply, subs PASS)
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-subscriptions.mjs --file staging-subscriptions.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-subscriptions.mjs --file staging-subscriptions.json --apply
```

The `subscriptions` provider stays behind `VITE_BACKEND_subscriptions` (unset in
production); it needs `businesses` on Supabase (the `business_user_id → business_id`
bridge). No Edge Function.

---

## Step 18 — Promotions migration (staging only)

`export-promotions.mjs` (Base44 admin-token → `staging-promotions.json`, shape
`{ products, campaigns }`), then `migrate-promotions.mjs --file
staging-promotions.json [--apply] [--limit N]`.

- **`PromotionProduct` → `promotion_products`**: upsert keyed on `code` (unique).
  Fresh insert preserves the Base44 id; an existing row (matched on `code`, the
  seed's rows included) keeps its id and only drifting fields update.
- **`Campaign` → `campaigns`**:
  - `business_user_id` → Step-5 auth id → the owner's `business_owner` business.
    Unresolved user → `skipped(user-unresolved)`; resolved user with NO owned
    business → `skipped(no-business)` (run Step 7 / 14B first — never fabricated).
  - `product_code` → the migrated catalog row by `code` (`product_id` nullable);
    `venue_id` / `event_id` → migrated row or null + note.
  - `budget → budget_zar`; `campaign_type` / `objective` / `status` map 1:1
    (status → the `campaign_status` enum, identical to Base44).
  - `post_id` / `music_preferences` / `venue_name` / `event_name` / `product_name`
    are **dropped** (no column; proven zero reads/writes).
  - the Base44 `Campaign.id` (v4 UUID) is reused; `created_date → created_at`.
- `MIGRATION_TARGET ∈ {local,staging}` gate. Idempotent (dates compared by
  calendar day, numeric by value). `reconcile-promotions.mjs` (read-only):
  catalog field-level by `code`; campaigns preserved-id / business / product-by-code
  / venue / event / field-level.
- **The legacy `Promotion` entity is NOT migrated** — deferred to Phase 2. The
  Supabase provider's `listPromotions()` returns `[]` (no table, no data).

```bash
# dry run (reconcile shows products FAIL until --apply, campaigns PASS)
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-promotions.mjs --file staging-promotions.json

# apply
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-promotions.mjs --file staging-promotions.json --apply
```

The `promotions` provider stays behind `VITE_BACKEND_promotions` (unset in
production); it needs `businesses` on Supabase. No Edge Function — a member
inserts a campaign under `campaigns_insert` and admins review via `campaigns_update`.

---

## Step 19 — Tonight domain (NO migration)

`tonight` has **no table, no entity, and no data**, so there is no export, no
migration script, and no reconciliation here. `tonight/supabase.ts` is pure
orchestration: it composes the already-migrated `venues` / `events` (+
`event_artists`) / `artists` / `posts` / `checkins` providers with the same six
`Promise.all` queries the Base44 path runs. The feed is only as migrated as those
five source domains — migrate them (and their data) first. Ranking
(`src/lib/tonight.js`) is client-side and unchanged. Provider tests:
`npm run test:tonight`. Flag: `VITE_BACKEND_tonight` (unset in production).

---

## Production checklist (DO NOT EXECUTE in Step 5 / 6 / 7 / 8 / 9 / 10 / 11 / 12 / 13 / 14B / 14C / 16 / 17 / 18 / 19)

- [ ] Staging migration reconciled clean and a sample of users completed the
      "set your new password" flow and logged in.
- [ ] Confirm the real Base44 export exposes an accurate email-confirmed field,
      OR accept "all confirmed" and document it.
- [ ] Manually review the admin list; decide `--confirm-admins`.
- [ ] Comms drafted: email + in-app banner for the cutover week explaining the
      one-time password reset. Google-OAuth users unaffected.
- [ ] Production Supabase project has `0001–0019` pushed, `[auth.external.google]`
      configured with real credentials, redirect URLs set.
- [ ] `MIGRATION_TARGET` is intentionally **not** wired for production in this
      tool — a production run is a deliberate, separately-approved step.
- [ ] `VITE_BACKEND_auth` stays **unset in production** until the cutover is
      approved. This step does not flip it.
- [ ] Backup / export the production `auth.users` + `profiles` before any run.
