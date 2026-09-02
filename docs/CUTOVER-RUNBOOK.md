# VIBES — Production Cutover Runbook

> **Status: PLAN ONLY. Nothing in this document has been executed.**
> Current HEAD when written: `8c6f8fa`. Migrations: `0001–0019`.
> Prerequisite: [`docs/PRODUCTION-SETUP.md`](PRODUCTION-SETUP.md) fully completed.
> Companion: [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) (the seam, schema, security),
> [`scripts/migration/README.md`](../scripts/migration/README.md) (the proven staging procedure this generalises).

This runbook takes the app from **Base44 (live)** to **Supabase (live)** one
domain-batch at a time, behind the per-domain `VITE_BACKEND_<domain>` flags,
with a working rollback at every step.

---

## 0. Ground rules (read before doing anything)

1. **`DEFAULT_PROVIDER` stays `'base44'` for the entire cutover.** It is never
   changed. It is the safety net: any domain whose flag is unset (or set to
   anything other than the literal `"supabase"`) resolves to Base44. Source of
   truth: `src/services/_backend.ts`.
2. **A cutover is a build-time change.** Flags are read from `import.meta.env` and
   baked into the bundle at `npm run build`. "Enabling a batch" = set the flags in
   the production hosting environment → trigger a production build → deploy.
   **Rollback = unset those flags → rebuild → redeploy.** There is no runtime
   toggle.
3. **Data migration is separate from and precedes the flag flip.** For every
   write-capable domain the production data must be migrated *and reconciled
   clean* before its flag is enabled, or users will see an empty/incomplete app.
4. **The production migration path does not exist yet.** Every `migrate-*.mjs`
   script is hard-gated to `MIGRATION_TARGET ∈ {local, staging}` in
   `scripts/migration/lib/config.mjs`. The guarded production path is designed
   (not built) in [`docs/PRODUCTION-SETUP.md` §D](PRODUCTION-SETUP.md#d-production-migration-tooling).
   Until it is built, every production `migrate` / `export` command below is
   written as **`COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION`**,
   with the *proven staging equivalent* shown for reference.
5. **Six exporters do not exist yet.** `export-*.mjs` exists for `users`,
   `bookings`, `business-applications`, `promotions`, `subscriptions`,
   `verification`. It does **not** exist for `venues`, `events`, `artists`,
   `social` (follows+reviews), `content` (posts+comments+likes), or `engagement`
   (checkins+rewards). Those must be written before Batches 3–7 — see the
   pre-cutover task list below.
6. **One batch per day, minimum.** Do not start batch _N+1_ until batch _N_ has
   passed its smoke tests and its full soak period with no regressions.
7. **The whole app is auth-gated** (`App.jsx` wraps every route except
   `/login`, `/register`, `/forgot-password`, `/reset-password`,
   `/set-new-password`, `/oauth/consent` in `ProtectedRoute`). Batch 1 therefore
   gates the entire product; treat it as the highest-stakes step.

---

## 1. Pre-cutover implementation tasks (must be done and merged BEFORE Batch 1)

These are called out by the final audit. Each is separate, testable work. None
were done in Step 20.

| # | Task | Why it blocks cutover | Batch it unblocks |
|---|---|---|---|
| P1 | Build the guarded `MIGRATION_TARGET=production` path in `scripts/migration/lib/config.mjs` + all `migrate-*.mjs` (design in PRODUCTION-SETUP §D) | No production data can be migrated at all | all |
| ~~P2~~ | **DONE (Step 22).** `export-venues.mjs`, `export-events.mjs`, `export-artists.mjs`, `export-social.mjs`, `export-content.mjs`, `export-engagement.mjs` + the shared `lib/export-base44.mjs` helper + `__tests__/exporters.test.mjs` (32 tests). Each guards `MIGRATION_TARGET=production` and refuses without Base44 creds; `--dry-run` supported; KEEP whitelist proven to cover every field the migrate mapper reads. | — | 3, 4, 5, 6, 7 |
| P3 | `event.status` fix: switch `EventCard.jsx`, `Events.jsx`, `Discover.jsx` from `event.status === 'live'` to `isLiveNow(event)` from `src/lib/tonight.js`. **Do NOT synthesize a `status` column in the provider.** | Supabase `events` have no `status` field → LIVE badge + "Open now" filter silently no-op after Batch 4 | 4 |
| P4 | Legacy `Promotion` / Offers-tab decision: run a production **row-count check** on the Base44 `Promotion` entity (`Promotions.list()` count). If 0 → remove the `VenueProfile.jsx` "Offers" tab as cleanup. If >0 → decide migrate-to-new-table vs. accept-the-loss. **Do not delete the UI blind.** | `promotions.listPromotions()` returns `[]` on Supabase; Offers tab goes permanently empty after Batch 8 | 8 |
| P5 | Base44 SDK analytics: strip / disable the analytics init in `src/api/base44Client.js` for the production build so the independent deployment generates no Base44 analytics traffic or `/api/apps/<appId>/analytics/track/batch` 404 noise | Cosmetic + privacy; not a functional blocker | any (before public launch) |
| P6 | `media.base44.com` legacy media: run `migrate-storage.mjs` to completion so every `*_path` / `photos[]` value is a Supabase Storage path. Production cutover should **not** intentionally keep Base44's CDN as a permanent runtime dependency; any exception must be explicitly approved. | Old images keep loading from Base44 after Batch 2 otherwise | 2 |
| P7 | `check_ins` lat/lng privacy: replace the public `check_ins_select USING(true)` read path with a **column-scoped view/query that excludes `lat`/`lng`** so migrated historical coordinates are not exposed. Prefer a view over deleting historical data. (New migration `0020` — separately approved.) | Any authenticated user can currently read every check-in's physical coordinates | 7 |
| P8 | Base44 MCP: decide whether the app's MCP server (`base44/mcp.json`, `/oauth/consent` route, `respond_staff_association` + `view_verification_doc` tools) is actively required. If not → remove the route + `base44/` config as cleanup. If yes → rebuilding it on Supabase is **separate future work**, not part of this migration. | `/api/apps/<appId>/mcp/*` endpoints cease to exist off Base44 hosting → the route breaks | any (before Base44 hosting is torn down) |
| P9 | Auth comms: finalise the one-time "set your new password" email + in-app banner copy; pick the cutover week; confirm Google-OAuth users are unaffected | Migrated users have no usable password until they use the recovery link | 1 |

**Full local gate must be green** on the commit that enables each batch:

```bash
npm run lint
npm run typecheck:services
npm test
npm run test:rls
npm run build
# stack-backed (needs `npx supabase start`):
npm run test:auth && npm run test:profiles && npm run test:venues && npm run test:events \
 && npm run test:artists && npm run test:social && npm run test:content && npm run test:checkins \
 && npm run test:rewards && npm run test:storage && npm run test:businesses && npm run test:verification \
 && npm run test:bookings && npm run test:subscriptions && npm run test:promotions && npm run test:tonight \
 && npm run test:functions && npm run test:migration
npx supabase db lint --local --fail-on error
```

(CI runs all of this — see [`docs/PRODUCTION-SETUP.md` §C](PRODUCTION-SETUP.md#c-github--cicd).)

---

## 2. Cutover dependency order

The audit's dependency graph, as batches. Each batch's flags may only be enabled
once **every** flag in the batches above it is enabled and soaked.

| Batch | Domains | `VITE_BACKEND_*` flags enabled (cumulative) |
|---|---|---|
| 1 | auth, profiles | `auth`, `profiles` |
| 2 | storage | `+ storage` |
| 3 | businesses, venues | `+ businesses`, `venues` |
| 4 | events (carries `event_artists`) | `+ events` |
| 5 | artists (carries `promoter_profiles`, `staff_profiles`) | `+ artists` |
| 6 | follows, reviews, posts, comments (`likes` rides `posts`) | `+ follows`, `reviews`, `posts`, `comments` |
| 7 | checkins, rewards | `+ checkins`, `rewards` |
| 8 | verification, bookings, subscriptions, promotions | `+ verification`, `bookings`, `subscriptions`, `promotions` |
| 9 | tonight | `+ tonight` — **all 18 enabled** |

`event_artists` follows `VITE_BACKEND_events`. `likes` follows
`VITE_BACKEND_posts`. `tonight` is pure orchestration of Batches 3–7 and has no
data or flag dependency beyond them.

---

## 3. Global rollback model

**Mechanism (every batch):**

```
# hosting environment
unset VITE_BACKEND_<domain>   # for each domain in the batch (and every later batch)
# then
trigger production build → deploy
# verify
app resolves those domains back to Base44 (activeBackends() in a dev console / a diagnostic route)
```

Base44 data is **never touched** by the Supabase path, so Base44 is always a
valid target to roll back to.

**Universal rollback limitation — Supabase-only rows.** Any row *created or
updated through the Supabase provider while a batch was live* exists only in
Supabase. On rollback it becomes invisible (the app reads Base44 again). On a
later re-cutover:
- migrated rows re-dedupe cleanly (every `migrate-*.mjs` preserves the Base44
  UUID and is idempotent — `if (rowId) {match by id} else {fallback}`), but
- net-new Supabase rows have Supabase-generated UUIDs with no Base44 counterpart
  and need a **separate manual reconciliation** (export them, replay into Base44,
  or accept the loss).

Mitigation: keep each batch's live window short before you're confident, and for
Batch 7 use a **write freeze** (see §Batch 7).

**Per-batch rollback risk classes:**

| Class | Batches | Risk |
|---|---|---|
| **Operationally one-way** | 1 (auth, profiles) | Base44 logins still work, but Supabase-set passwords and any signup during the window do not exist in Base44. Rolling back auth means those users cannot log in with what they just set. Treat as a point of no return once real users have set passwords. |
| **Highest data-drift** | 7 (checkins, rewards) | The reward ledger is append-only (`guard_ledger_immutable`, migration 0015) — a coin award made on Supabase **cannot be reversed** and is not in Base44. On rollback, affected users see a coin-balance discrepancy. |
| **Orphaned objects** | 2 (storage) | Files uploaded to the `uploads` / `media` buckets during the window remain in Supabase Storage after rollback (their owning DB rows are back on Base44). Harmless but untidy — `reconcile-storage.mjs --orphans` lists them. |
| **Supabase-only rows** | 3, 4, 5, 6, 8 | Standard drift per the universal limitation above. IDs are preserved so migrated rows re-dedupe; in-window creations need manual handling. |
| **Fully reversible** | 9 (tonight) | No table, no data, no writes. Flip the flag back — instant, zero risk. |

---

## 4. Cadence

- **~1 batch per day.** A batch = enable → deploy → smoke test → soak → sign off.
- **Do not advance** to the next batch until the current one has:
  1. passed every application smoke test on production,
  2. completed its minimum soak with no new error-rate spike, no user reports,
  3. been signed off by the operator.
- **Batch 7 is the exception:** it runs inside the **shortest possible write
  window / freeze** because the coin ledger is irreversible. Schedule it for a
  low-traffic hour. Do not batch it with anything else.
- Batches 3–8 may be compressed to fewer days *only if* every prior batch is
  green and the team is actively monitoring. Batch 1 always gets its own day (or
  more).

---

## 5. The batches

Every batch below follows the same template. Commands shown as
`# STAGING (proven)` exist today and were used to validate the domain in staging;
the production form is `COMMAND TO BE DEFINED DURING PRODUCTION-SETUP
IMPLEMENTATION` until task **P1** lands.

Environment variable shorthand used below:

```
PROD_SUPABASE_URL              = https://<prod-ref>.supabase.co
PROD_SERVICE_ROLE_KEY         = <production service role key>   # server-only, never a VITE_ var
```

---

### Batch 1 — auth + profiles

**Prerequisites**
- Tasks P1 (prod migration path) and P9 (auth comms) complete.
- Production Supabase project live: migrations `0001–0019` pushed, all 9 Edge
  Functions deployed, 3 storage buckets present, `[auth.external.google]`
  configured with real credentials, `site_url` + `additional_redirect_urls` set
  to the production domain, SMTP configured. (PRODUCTION-SETUP §B.)
- A full production `auth.users` + `profiles` backup taken *immediately before*.
- Google-OAuth users identified (they are unaffected by the password flow).

**Flags enabled after this batch:** `VITE_BACKEND_auth`, `VITE_BACKEND_profiles`

**Provider before:** auth → base44, profiles → base44
**Provider after:** auth → supabase, profiles → supabase
(`DEFAULT_PROVIDER` still `base44`; every other domain still base44.)

**Production data that must already exist:** none in Supabase yet — this batch
*creates* it.

**Migration scripts (in order):**
1. `export-users.mjs` → `production-users.json`
2. `migrate-users.mjs --file production-users.json` (creates `auth.users` +
   full `profiles` rows, preserving the Base44 user id as `auth.users.id`)
3. `migrate-profiles.mjs --file production-users.json` (profiles-only
   re-runnable pass; requires step 2 first)

**Reconciliation:** `migrate-users.mjs --apply` ends with the reconciliation
table (every row must be `PASS` or it exits 1). `migrate-profiles.mjs --apply`
ends with a read-only field-level reconcile. Standalone:
`scripts/migration/lib/reconcile.mjs` + `reconcile-profiles.mjs`.

**Exact commands**

```bash
# 1. EXPORT
# STAGING (proven):
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
  node scripts/migration/export-users.mjs --out staging-users.json
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
#   (export-users.mjs against the production Base44 app, → production-users.json)

# 2. DRY RUN (no writes)
# STAGING (proven):
MIGRATION_TARGET=staging SUPABASE_URL=<staging-url> SUPABASE_SERVICE_ROLE_KEY=<staging-key> \
  node scripts/migration/migrate-users.mjs --file staging-users.json
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
#   (MIGRATION_TARGET=production + explicit confirm flag + --dry-run, per PRODUCTION-SETUP §D)

# 3. APPLY
# STAGING (proven):
MIGRATION_TARGET=staging SUPABASE_URL=<staging-url> SUPABASE_SERVICE_ROLE_KEY=<staging-key> \
  node scripts/migration/migrate-users.mjs --file staging-users.json --apply [--confirm-admins]
MIGRATION_TARGET=staging SUPABASE_URL=<staging-url> SUPABASE_SERVICE_ROLE_KEY=<staging-key> \
  node scripts/migration/migrate-profiles.mjs --file staging-users.json --apply [--confirm-admins]
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION

# 4. RECOVERY LINKS ("set your new password")
# STAGING (proven): supabase admin generateLink({ type: 'recovery', ... redirectTo: '<app>/set-new-password' })
#   — see scripts/migration/README.md §4 for the exact node one-liner.
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] Dry run reports 0 duplicate emails, 0 unsafe discrepancies, expected
      Supabase count == Base44 count (minus explicitly-excluded rows).
- [ ] Admin list reviewed; `--confirm-admins` decision made.
- [ ] SMTP verified in production (send one test recovery email).
- [ ] Google OAuth round-trip works on the production domain (staging-tested).
- [ ] Rollback build (flags unset) is staged and one deploy away.

**Database checks (after apply, before flag flip)**
- [ ] `select count(*) from auth.users` == expected.
- [ ] `select count(*) from public.profiles` == `count(*) from auth.users`
      (the `handle_new_user` trigger + migration).
- [ ] 0 profiles with a null / empty required field beyond what Base44 had.
- [ ] `user_roles` admin rows match the reviewed admin list.
- [ ] Reconciliation table = all `PASS`.

**Application smoke tests (on production, flags enabled)**
- [ ] Existing email/password user: open recovery link → `/set-new-password` →
      set password → lands in the authenticated app.
- [ ] That user logs out, logs back in with the new password.
- [ ] Google-OAuth user: sign in → no password prompt → lands in the app.
- [ ] Brand-new signup → email (confirmation behaviour per P/decision #12) →
      `/onboarding` → Home renders.
- [ ] `useCurrentUser` / `AuthContext` populate `user.id`, `user.roles`,
      `user.city`, `user.avatar_url`.
- [ ] A self profile edit in `/settings` succeeds (routes through the
      `updateMyProfile` Edge Function; `profiles` UPDATE is admin-only RLS).
- [ ] Account deactivation in `/settings` succeeds (`deactivateMyAccount` Edge
      Function).
- [ ] `/admin` loads for an admin; redirects for a non-admin.

**Browser verification checklist**
- [ ] No console errors on load, `/settings`, `/profile`.
- [ ] Network tab: auth calls hit `<prod-supabase>/auth/v1/*` and
      `<prod-supabase>/rest/v1/profiles`, all 2xx.
- [ ] No `403 auth_required` redirect loop.
- [ ] localStorage has a `vibes-auth` session; **no `service_role` token
      anywhere**.
- [ ] No requests to `media.base44.com` for the current user's avatar (P6).

**Minimum soak:** 24–48 h (this batch gates the whole product).

**Success criteria**
- Error rate for auth endpoints within normal range for 24 h.
- A representative sample of real users has completed the password reset and
  logged in (track via the comms channel / support).
- Zero unresolved auth-related support tickets.

**Rollback procedure**
1. Unset `VITE_BACKEND_auth` and `VITE_BACKEND_profiles` (and every later batch's
   flags, though none should be enabled yet).
2. Trigger production build → deploy.
3. Confirm the app authenticates against Base44 again.

**Rollback limitations**
- **Operationally one-way.** Base44 passwords are unchanged so Base44 login
  still works — but any user who set a Supabase password, or signed up during the
  window, has no Base44 credential. Communicate before rolling back; expect
  support load.
- Profiles edited via the Supabase Edge Function during the window are not
  reflected in Base44.

**In-window data-drift handling**
- Keep a list of user ids that signed up or reset their password during the
  window (query `auth.users` by `created_at` / `updated_at`). If a rollback
  happens, these users get a targeted "log in via the old system / contact
  support" message.

**Write freeze required?** No — but schedule the batch for a low-traffic window
and keep the soak short-to-decision.

---

### Batch 2 — storage

**Prerequisites**
- Batch 1 enabled and soaked.
- Task P6 understood (this batch is what makes P6 runnable).
- The 3 production buckets exist (`uploads` public, `media` public/service-write-only,
  `verification` private) — created by the `0018` INSERTs on `db push`.

**Flags enabled after this batch:** `+ VITE_BACKEND_storage`

**Provider before:** storage → base44
**Provider after:** storage → supabase

**Production data that must already exist:** none new — but every media column
in the production DB currently holds a Base44/Wix CDN URL verbatim. This batch's
migration re-homes them.

**Migration scripts:** `migrate-storage.mjs` — **no export file**; the source is
the production Supabase DB's own `*_path` / `photos[]` / `media_path` /
`author_avatar` columns. Verification-bucket documents are **not** touched here
(deferred to Batch 8).

**Reconciliation:** `reconcile-storage.mjs` (read-only) — a Storage path whose
object is missing → `dangling` (hard fail); a value still on a Base44 host →
`unmigrated` (info); `--orphans` walks the bucket for unreferenced objects.

**Exact commands**

```bash
# DRY RUN
# STAGING (proven):
MIGRATION_TARGET=staging SUPABASE_URL=<staging-url> SUPABASE_SERVICE_ROLE_KEY=<staging-key> \
  node scripts/migration/migrate-storage.mjs
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION

# APPLY (repeat until reconcile shows 0 `unmigrated`)
# STAGING (proven):
MIGRATION_TARGET=staging SUPABASE_URL=<staging-url> SUPABASE_SERVICE_ROLE_KEY=<staging-key> \
  node scripts/migration/migrate-storage.mjs --apply
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] `media` bucket exists and is public; `uploads` public; `verification`
      private (PRODUCTION-SETUP §B).
- [ ] Storage `objects` RLS policies present (migration `0018`): `uploads_*`,
      `media_public_read`, `verification_*`.
- [ ] Enough Storage quota for the full media set.

**Database checks**
- [ ] After each `--apply` pass: count of media columns still matching
      `^https?://(media\.base44\.com|static\.wixstatic\.com)` is strictly
      decreasing, trending to 0.
- [ ] 0 media columns set to `null` by the migration (it never nulls).
- [ ] `reconcile-storage.mjs`: 0 `dangling`.

**Application smoke tests**
- [ ] Avatar renders on `/profile` (from a `media/...` Storage path resolved by
      `toPublicUrl`).
- [ ] A venue cover / event flyer renders on the relevant page.
- [ ] Upload a new avatar in `/settings` → lands at
      `uploads/{uid}/<uuid>.<ext>` → renders immediately.
- [ ] A still-legacy `media.base44.com` URL (if any remain) still renders via the
      `<Image>` transform pipeline (until P6 completes).

**Browser verification checklist**
- [ ] Images load from `<prod-supabase>/storage/v1/object/public/media/...` (or
      `.../uploads/...`), 2xx.
- [ ] No broken-image icons on Home / Discover / a venue page / a profile.
- [ ] Post-P6: **zero** requests to `media.base44.com` / `static.wixstatic.com`.

**Minimum soak:** 12–24 h.

**Success criteria**
- Every media column in production is a Supabase Storage path (P6 done).
- No image-load error spike.

**Rollback procedure:** unset `VITE_BACKEND_storage` → rebuild → deploy.

**Rollback limitations**
- Files uploaded to `uploads` / `media` during the window stay in Supabase
  Storage (their DB rows are back on Base44). `reconcile-storage.mjs --orphans`
  lists them; delete manually if desired.
- If the migration rewrote a column to a Storage path and you roll back, that
  row's media column (on the Base44 side) is unaffected — but note that
  `migrate-storage.mjs` writes to the *Supabase* DB, so on rollback those
  rewritten Supabase rows are simply not read. Re-cutover picks up where it left
  off (idempotent).

**In-window data-drift handling:** none beyond orphaned objects.

**Write freeze required?** No.

---

### Batch 3 — businesses + venues

**Prerequisites**
- Batches 1–2 enabled and soaked.
- `export-venues.mjs` and `export-business-applications.mjs` both exist (P2 done, Step 22).

**Flags enabled after this batch:** `+ VITE_BACKEND_businesses`, `VITE_BACKEND_venues`

**Provider before:** businesses → base44, venues → base44
**Provider after:** businesses → supabase, venues → supabase

**Production data that must already exist:** Batch 1 (`auth.users` — venue owners
and business members must resolve by email).

**Migration scripts (in order):**
1. `export-business-applications.mjs` → `production-business-applications.json`;
   `export-venues.mjs` → `production-venues.json`.
2. `migrate-venues.mjs --file production-venues.json` — lands `public.venues`
   **and** the synthesised minimal `businesses` + `business_members`
   (`business_owner`) each venue needs (`venues.business_id` is NOT NULL,
   `businesses` has no client INSERT). Base44 `Venue.id` (v4 UUID) preserved.
3. `migrate-business-applications.mjs --file production-business-applications.json`
   — reuses the `createVenue`/step-2-synthesised business per owner; preserves
   the Base44 `BusinessApplication.id` (the bridge for verification documents in
   Batch 8).

**Reconciliation:** `reconcile-venues.mjs`, `reconcile-business-applications.mjs`
(both read-only; run after each `--apply`).

**Exact commands**

```bash
# EXPORT
# STAGING (both exporters exist):
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> \
  node scripts/migration/export-business-applications.mjs --out staging-business-applications.json
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> \
  node scripts/migration/export-venues.mjs --out staging-venues.json   # add --dry-run to preview
# PRODUCTION (both):
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION

# DRY RUN
# STAGING (proven):
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-venues.mjs --file staging-venues.json
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-business-applications.mjs --file staging-business-applications.json
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION

# APPLY
# STAGING (proven):
… node scripts/migration/migrate-venues.mjs --file staging-venues.json --apply
… node scripts/migration/migrate-business-applications.mjs --file staging-business-applications.json --apply
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] Every venue owner and business member email resolves to an `auth.users`
      row (dry run reports `skipped(owner-unresolved)` count — must be
      understood/accepted).
- [ ] `createVenue` + `createBusinessApplication` Edge Functions deployed and
      returning 401 for an anonymous request.

**Database checks**
- [ ] `count(*) venues` == migrated count; ids preserved (spot-check 5 Base44
      ids exist as `venues.id`).
- [ ] Every `venues.business_id` points at a real `businesses` row; every such
      business has a `business_owner` in `business_members`.
- [ ] `count(*) business_applications` == migrated; `BusinessApplication.id`
      preserved.
- [ ] Server-controlled columns (`verified`, `featured`, `subscription_tier`)
      match Base44 values, not defaults.
- [ ] `reconcile-venues.mjs` + `reconcile-business-applications.mjs` clean.

**Application smoke tests**
- [ ] Home / Discover / `/venues` render venues from Supabase (correct
      `vibe_score`, `verified` badge, `city`).
- [ ] `/venue/:id` loads (About tab); map + address correct.
- [ ] Business owner: `/business` dashboard loads; `BizVenue` shows their venue.
- [ ] Create a new venue via `BusinessRegister` → `createVenue` Edge Function →
      `201`; venue appears; DB row has `business_id` = caller's own business.
- [ ] Edit the venue (`BizVenue`) → `updateVenue` direct RLS → `200`.
- [ ] Start a business application (`Verification` → business) →
      `createBusinessApplication` → one open application returned.
- [ ] A non-owner cannot edit someone else's venue (IDOR check).
- [ ] `/admin` → AdminBusinessApps lists applications; AdminFeatured toggles a
      venue's `featured` (admin path).

**Browser verification checklist**
- [ ] Venue/business reads hit `<prod-supabase>/rest/v1/venues` /
      `business_applications`, 2xx.
- [ ] Writes hit `.../functions/v1/createVenue` etc., 2xx.
- [ ] No `service_role` in the browser.

**Minimum soak:** 24 h.

**Success criteria:** venues render everywhere, owners can manage their venue,
admin surfaces work, no error spike.

**Rollback procedure:** unset `VITE_BACKEND_businesses` + `VITE_BACKEND_venues`
(and `events`/`artists`/… if enabled) → rebuild → deploy.

**Rollback limitations:** venues / applications created during the window live
only in Supabase; IDs preserved so a re-cutover dedupes them, but Base44 will not
show them until re-cutover. A venue owner who registered during the window has a
synthesised Supabase business with no Base44 counterpart.

**In-window data-drift handling:** snapshot `venues` + `business_applications`
`where created_at > <flag-flip time>` before any rollback; replay into Base44 or
accept.

**Write freeze required?** No (short windows + monitoring suffice).

---

### Batch 4 — events

**Prerequisites**
- Batches 1–3 enabled and soaked.
- `export-events.mjs` exists (Step 22).
- Task **P3**: `event.status` → `isLiveNow()` fix merged (or the LIVE-badge
  regression on Discover/Events explicitly accepted for now).

**Flags enabled after this batch:** `+ VITE_BACKEND_events` (also switches
`event_artists`).

**Provider before:** events → base44
**Provider after:** events → supabase

**Production data that must already exist:** Batches 1 (promoters/hosts) + 3
(venues — an event's `venue_id` must resolve to a migrated venue or the event is
`skipped`).

**Migration scripts:** `export-events.mjs` → `production-events.json`;
`migrate-events.mjs --file production-events.json`. Resolves `venue_id` to a
migrated venue (skips + reports if the venue isn't migrated — never fabricates a
venue), `promoter_id` to a Step-1 auth id; legacy `status:'cancelled'` →
`publication_status='cancelled'`. `Event.id` preserved.
**`event_artists`** are migrated by this step too (they ride the events flag);
**CommunityEvent stays on Base44** (lazy-delegated — it has fields with no
`public.events` column; separate schema decision, out of scope).

**Reconciliation:** `reconcile-events.mjs` (read-only).

**Exact commands**

```bash
# EXPORT (exporter exists — Step 22):
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> \
  node scripts/migration/export-events.mjs --out staging-events.json
# STAGING (migrate step):
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-events.mjs --file staging-events.json          # dry run
… node scripts/migration/migrate-events.mjs --file staging-events.json --apply  # apply
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] Every event's `venue_id` resolves to a migrated venue (dry-run
      `skipped(venue-unresolved)` count reviewed and accepted).
- [ ] Task P3 status: fix merged, or LIVE-badge gap on Discover/Events accepted.

**Database checks**
- [ ] `count(*) events where kind='venue'` == migrated; ids preserved.
- [ ] `count(*) event_artists` == migrated; `artist_name` embed resolves.
- [ ] `start_at` / `end_at` are correct instants (compare 5 against Base44
      `start_time`).
- [ ] `publication_status` distribution matches Base44 (drafts hidden by
      `events_select`).
- [ ] `featured` matches Base44 (not reset by the guard).
- [ ] `reconcile-events.mjs` clean.

**Application smoke tests**
- [ ] Home "Live Now" / "Starting Soon" / "Tables Available" populate correctly
      (uses `src/lib/tonight.js`, not raw `event.status`).
- [ ] `/events` grid + `/discover` Events tab render published events; drafts
      hidden.
- [ ] `/event/:id` loads; venue name embedded; DJ lineup shows confirmed
      `event_artists`.
- [ ] LIVE badge behaviour matches the P3 decision.
- [ ] "Open now" quick-filter on Discover behaves per P3.
- [ ] Business owner creates + publishes an event (`EventEditor` →
      `createEvent` direct RLS → `201`); adds a DJ (`createEventArtist`).
- [ ] Artist confirms a lineup request (`respondEventArtist` Edge Function).
- [ ] A non-owner cannot edit the event; owner cannot escalate `featured`
      (`guard_events`).
- [ ] Community events still work (still on Base44).

**Browser verification checklist**
- [ ] Event reads hit `<prod-supabase>/rest/v1/events?select=*,venues(name)`, 2xx.
- [ ] `event_artists` reads include the `artists(stage_name)` embed.
- [ ] No console errors on `/events`, `/event/:id`, `/discover`.

**Minimum soak:** 24 h.

**Success criteria:** events render everywhere; create/edit/lineup flows work;
Home rails correct.

**Rollback procedure:** unset `VITE_BACKEND_events` (+ later flags) → rebuild →
deploy.

**Rollback limitations:** events / lineup rows created in-window are Supabase-only
(IDs preserved). CommunityEvent unaffected (never left Base44).

**In-window data-drift handling:** snapshot `events` + `event_artists`
`where created_at > <flip>`; replay or accept.

**Write freeze required?** No.

---

### Batch 5 — artists

**Prerequisites**
- Batches 1–4 enabled and soaked.
- `export-artists.mjs` exists (Step 22).

**Flags enabled after this batch:** `+ VITE_BACKEND_artists` (also switches
`promoter_profiles`, `staff_profiles`).

**Provider before:** artists → base44
**Provider after:** artists → supabase

**Production data that must already exist:** Batches 1 (users), 3 (venues — a
`StaffProfile.venue_id`), 4 (events — `event_artists` already migrated in Batch 4;
the artist rows they reference must exist, so if any lineup pointed at an
unmigrated artist it was skipped in Batch 4 and should be re-reconciled after
this batch).

**Migration scripts:** `export-artists.mjs` → `production-artists.json`
(object with any of `{ artists, promoters, staff, eventArtists }` keys);
`migrate-artists.mjs --file production-artists.json`. `user_id` resolves to a
Step-1 auth id; `unique(user_id)` enforced newest-first; unresolved venue on a
staff profile → null + note. **Note:** approving a staff association also sets
`verification_status='verified'` (Base44 coupling preserved — decouple is a
documented Step-9 follow-up, not part of cutover).

**Reconciliation:** `reconcile-artists.mjs` (read-only); then re-run
`reconcile-events.mjs` to confirm any Batch-4 `skipped` lineups now resolve.

**Exact commands**

```bash
# EXPORT (exporter exists — Step 22; { artists, promoters, staff, eventArtists }):
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> \
  node scripts/migration/export-artists.mjs --out staging-artists.json
# STAGING (migrate step):
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-artists.mjs --file staging-artists.json          # dry run
… node scripts/migration/migrate-artists.mjs --file staging-artists.json --apply  # apply
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] Dry run: `skipped(user-unresolved)` / `skipped(duplicate-user)` counts
      reviewed.
- [ ] `respondStaffAssociation` Edge Function deployed.

**Database checks**
- [ ] `count(*)` for `artists` / `promoter_profiles` / `staff_profiles` ==
      migrated.
- [ ] `unique(user_id)` holds on all three.
- [ ] `follower_count` carried (static snapshot — not `count(follows)`).
- [ ] Any Batch-4 lineup that was `skipped(artist-unresolved)` now resolves
      (re-run `reconcile-events.mjs`).
- [ ] `reconcile-artists.mjs` clean.

**Application smoke tests**
- [ ] Home "DJs Playing Tonight" resolves artist names for confirmed lineups.
- [ ] `/discover` DJs / Promoters tabs render.
- [ ] `/artist/:id` loads; events they're on show.
- [ ] Artist / promoter / staff dashboards load and show the right data.
- [ ] A DJ edits their profile (`updateArtist` direct RLS).
- [ ] A venue owner approves a staff association (`respondStaffAssociation`
      Edge Function) → association status flips → `verification_status` also
      moves to `verified` (known coupling).
- [ ] Admin verifications surface (`AdminVerifications` reads `artists`).

**Browser verification checklist**
- [ ] `artists` / `promoter_profiles` / `staff_profiles` reads 2xx.
- [ ] No console errors on the four dashboards + `/artist/:id`.

**Minimum soak:** 24 h.

**Success criteria:** artist data renders; dashboards work; lineup names
resolve; no error spike.

**Rollback procedure:** unset `VITE_BACKEND_artists` (+ later flags) → rebuild →
deploy.

**Rollback limitations:** profiles + staff approvals made in-window are
Supabase-only. A staff approval also moved `verification_status` — re-run
`reconcile-artists.mjs` on re-cutover.

**In-window data-drift handling:** snapshot the three tables `where created_at >
<flip>` + any `verification_status` transitions; replay or accept.

**Write freeze required?** No.

---

### Batch 6 — follows + reviews + posts + comments (likes rides posts)

**Prerequisites**
- Batches 1–5 enabled and soaked.
- `export-social.mjs` and `export-content.mjs` exist (Step 22).

**Flags enabled after this batch:** `+ VITE_BACKEND_follows`,
`VITE_BACKEND_reviews`, `VITE_BACKEND_posts`, `VITE_BACKEND_comments`
(`likes` follows `VITE_BACKEND_posts`).

**Provider before:** all four → base44
**Provider after:** all four → supabase

**Production data that must already exist:** Batches 1 (users), 3 (venues),
4 (events), 5 (artists) — every FK target.

**Migration scripts (in order):**
1. `export-social.mjs` → `production-social.json` `{ follows, reviews }`;
   `export-content.mjs` → `production-content.json`
   `{ posts, comments, likes }`.
2. `migrate-social.mjs --file production-social.json` — follows: Base44 untyped
   `target_id` → typed FK column by `target_type`; reviews: `text`↔`body`,
   `user_id`↔`author_id`, cross-user names via the `profiles_public` embed.
3. `migrate-content.mjs --file production-content.json` — order posts → comments
   (needs posts) → likes (needs posts). `media_url` kept **verbatim** (Base44
   CDN URLs) — Batch 2's storage migration only touches columns it recognises;
   run `migrate-storage.mjs` again after this batch to re-home post media.

**Reconciliation:** `reconcile-social.mjs`, `reconcile-content.mjs` (read-only);
then `migrate-storage.mjs --apply` + `reconcile-storage.mjs` to catch post media.

**Exact commands**

```bash
# EXPORT (both exporters exist — Step 22):
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> node scripts/migration/export-social.mjs  --out staging-social.json
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> node scripts/migration/export-content.mjs --out staging-content.json
# STAGING (migrate steps):
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-social.mjs   --file staging-social.json            # dry run
… node scripts/migration/migrate-social.mjs   --file staging-social.json   --apply  # apply
… node scripts/migration/migrate-content.mjs  --file staging-content.json           # dry run
… node scripts/migration/migrate-content.mjs  --file staging-content.json  --apply  # apply
… node scripts/migration/migrate-storage.mjs  --apply                               # re-home post media
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] All FK targets migrated (Batches 3–5 green).
- [ ] Dry runs: unresolved-author / unresolved-post / bad-rating counts reviewed
      (a bad rating is *unmappable*, never rounded).

**Database checks**
- [ ] `count(*)` for `follows` / `reviews` / `posts` / `comments` / `likes` ==
      migrated.
- [ ] `follows` typed columns populated per `target_type`; `follows` unique key
      holds.
- [ ] `reviews` unique `(venue_id, author_id)` holds.
- [ ] `likes` composite PK `(post_id, user_id)` holds.
- [ ] `likes_count` / `comments_count` / `follower_count` are static snapshots
      (unchanged — matches Base44).
- [ ] Post media: after `migrate-storage.mjs`, 0 `media_path` still on a Base44
      host (P6).
- [ ] `reconcile-social.mjs` + `reconcile-content.mjs` + `reconcile-storage.mjs`
      clean.

**Application smoke tests**
- [ ] `/activity` feed renders posts + comments from Supabase, media loads.
- [ ] Follow / unfollow a venue and an artist (typed column + generated
      `target_id`); repeat-follow is idempotent.
- [ ] Create a post (+ media upload), a comment, a like; unlike (idempotent).
- [ ] `/venue/:id` Reviews tab renders; cross-user reviewer names show (via
      `profiles_public` embed).
- [ ] Home "People Are Posting" + "Trending Tonight" (uses real post/checkin
      signals) populate.
- [ ] Moderator can hide a post; a normal user cannot edit someone else's post.
- [ ] A spoofed `author_id` on create is rejected (`403` / RLS).

**Browser verification checklist**
- [ ] Reads for all four domains 2xx; `profiles_public!author_id` embed hint
      present on posts/comments/reviews.
- [ ] No console errors on `/activity`, `/venue/:id` (Reviews), Home.
- [ ] Post media loads from Supabase Storage (P6).

**Minimum soak:** 24 h.

**Success criteria:** social/content renders; create/like/comment/follow/review
flows work; moderation works.

**Rollback procedure:** unset the four flags (+ later) → rebuild → deploy.

**Rollback limitations:** posts / comments / likes / follows / reviews created
in-window are Supabase-only (IDs preserved). Counts are snapshots either way.
Post media uploaded in-window → orphaned Storage objects on rollback.

**In-window data-drift handling:** snapshot the five tables `where created_at >
<flip>`; replay or accept.

**Write freeze required?** No.

---

### Batch 7 — checkins + rewards  ⚠️ SHORT WRITE FREEZE

**Prerequisites**
- Batches 1–6 enabled and soaked.
- `export-engagement.mjs` exists (Step 22).
- Task **P7**: `check_ins` lat/lng public-read restriction (migration `0020`,
  separately approved) merged and pushed to production — **before** this batch,
  so migrated coordinates are not exposed the moment check-ins go live.
- A **maintenance window** scheduled at a low-traffic hour, communicated to users.

**Flags enabled after this batch:** `+ VITE_BACKEND_checkins`, `VITE_BACKEND_rewards`
(they move together — a check-in writes a reward).

**Provider before:** checkins → base44, rewards → base44
**Provider after:** checkins → supabase, rewards → supabase

**Production data that must already exist:** Batches 1 (users — the coin
`profiles.coin_balance` / opening ledger already landed in Batch 1's user
migration), 3 (venues), 4 (events).

**Migration scripts:** `export-engagement.mjs` →
`production-engagement.json` `{ checkIns, rewards }`;
`migrate-engagement.mjs --file production-engagement.json`.
**Check-in facts only** — `coins_awarded` is carried as a number but **no new
`reward_ledger` row is created** (Batch 1's opening-balance ledger row already
includes every historical reward; re-adding would double-count). A second
reward-bearing check-in for the same `(user, venue, local day)` is re-inserted
with `coins_awarded=0` (sticky across re-runs).

**Reconciliation:** `reconcile-engagement.mjs` (read-only) — check-in
fields/relationships/instants **plus** reward invariants: `coin_balance ==
sum(delta)` (HARD), opening `delta == sum(base44 deltas)`. Invariants are scoped
to the users this run migrated.

**The write freeze**

1. **Announce** the maintenance window (in-app banner + comms).
2. At window start, **disable check-in writes on Base44** for the freeze
   duration — `COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION`
   (Base44 does not expose a clean "read-only" switch; options: a temporary
   client-side guard shipped in the pre-freeze build that hides/disables the
   `CheckInButton`, or a Base44 function change — decide during PRODUCTION-SETUP).
3. **Export** the final Base44 check-in + reward state
   (`export-engagement.mjs`).
4. **Migrate + reconcile** into production Supabase (must be all `PASS`,
   `coin_balance == sum(delta)` for every migrated user).
5. **Flip** `VITE_BACKEND_checkins` + `VITE_BACKEND_rewards` → build → deploy.
6. **Verify** (smoke tests below) while still in the window.
7. **Re-enable** writes (now on Supabase) and **end** the window.

Target freeze length: **under 1 hour**. Nothing else changes in this window.

**Exact commands**

```bash
# EXPORT (exporter exists — Step 22; { checkIns, rewards }):
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> \
  node scripts/migration/export-engagement.mjs --out staging-engagement.json
# STAGING (migrate step):
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-engagement.mjs --file staging-engagement.json          # dry run
… node scripts/migration/migrate-engagement.mjs --file staging-engagement.json --apply  # apply
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] Migration `0020` (P7) live in production; `check_ins` public read no longer
      exposes `lat`/`lng`.
- [ ] `awardCheckInCoins` Edge Function deployed; returns 401 for anon.
- [ ] Batch 1's opening-balance ledger rows are intact in production
      (`ref_type = <opening balance>` — one per user, `coin_balance == sum(delta)`).
- [ ] Freeze mechanism decided and tested on staging.

**Database checks (inside the window, before re-enabling writes)**
- [ ] `count(*) check_ins` == migrated facts.
- [ ] **0 new reward-bearing ledger rows** created by this migration (only
      check-in facts + the pre-existing opening rows).
- [ ] For every migrated user: `profiles.coin_balance == sum(reward_ledger.delta)`.
- [ ] `check_ins_one_reward_per_day` partial unique index holds.
- [ ] `reconcile-engagement.mjs` — all HARD checks `PASS`.

**Application smoke tests (inside the window)**
- [ ] Check in at a venue → coins **+10**, balance updates.
- [ ] Immediately check in again at the same venue → **+0**, no ledger row.
- [ ] Check in at a *different* venue → **+10** again.
- [ ] `/profile` Check-ins tab + Coins tab render from Supabase; history matches
      Base44.
- [ ] Home "Most Checked-In" + check-in signals in "Trending" populate.
- [ ] Public check-in read (a second user / anon path) does **not** return
      `lat` / `lng` (P7).

**Browser verification checklist**
- [ ] `check_ins` read 2xx; response has no `lat` / `lng`.
- [ ] `.../functions/v1/awardCheckInCoins` 2xx; browser token role
      `authenticated`; **no `service_role`**.
- [ ] Exactly one `reward_ledger` reward row per successful new check-in.

**Minimum soak:** 24–48 h with **active balance monitoring** (alert on any
`coin_balance != sum(delta)`).

**Success criteria**
- Every migrated user's coin balance is correct and stable.
- Award-once-per-venue-per-day works.
- Zero coin-discrepancy support tickets.

**Rollback procedure:** unset `VITE_BACKEND_checkins` + `VITE_BACKEND_rewards`
(+ `tonight`) → rebuild → deploy. Re-enable Base44 check-in writes.

**Rollback limitations — HIGHEST RISK**
- The reward ledger is **append-only** (`guard_ledger_immutable`, migration
  0015) — coins awarded on Supabase during the live window **cannot be
  reversed**, and those awards are **not** in Base44.
- On rollback, affected users' Base44 coin balance is *lower* than what they saw
  on Supabase → visible discrepancy, support load.
- This is why the window is a **short freeze**: minimise the number of Supabase
  check-ins that happen before you're confident.

**In-window data-drift handling**
- If rolling back: export `reward_ledger where reason='check_in' and created_at >
  <flip>` and `check_ins where created_at > <flip>`; either credit the
  equivalent coins in Base44 manually, or communicate a one-time balance
  reconciliation to affected users. Do **not** attempt to delete ledger rows.

**Write freeze required?** **YES — short freeze, this batch only.**

---

### Batch 8 — verification + bookings + subscriptions + promotions

**Prerequisites**
- Batches 1–7 enabled and soaked.
- Exporters exist: `export-verification.mjs`, `export-bookings.mjs`,
  `export-subscriptions.mjs`, `export-promotions.mjs`.
- Task **P4**: the Base44 `Promotion` row-count check done and the
  migrate/defer/remove decision made.
- `BASE44_ADMIN_TOKEN` available (verification pulls private files via Base44
  `CreateFileSignedUrl` at apply time).

**Flags enabled after this batch:** `+ VITE_BACKEND_verification`,
`VITE_BACKEND_bookings`, `VITE_BACKEND_subscriptions`, `VITE_BACKEND_promotions`

**Provider before:** all four → base44
**Provider after:** all four → supabase

**Production data that must already exist:** Batches 1 (users), 3 (businesses +
venues — the `business_user_id → business_id` bridge, `BusinessApplication.id`),
4 (events).

**Migration scripts (independent — any order):**
- `export-verification.mjs` → `production-verification.json`;
  `migrate-verification.mjs --file production-verification.json` — resolves
  owner → application → business subject; one open `verification_requests` per
  business tagged with the newest `application_id`; fetches each **private**
  Base44 file via a signed URL and re-homes it to
  `verification/{uploaded_by}/<uuid>.<ext>`. **A failed download → no row,
  source untouched.** `--orphans` scans the private bucket.
- `export-bookings.mjs` → `production-bookings.json`;
  `migrate-bookings.mjs --file production-bookings.json` — `Booking.id` reused;
  unresolved venue → `skipped` (NOT NULL + restrict); missing `reference` → a
  generated `VB-MIG-<10hex>`.
- `export-subscriptions.mjs` → `production-subscriptions.json`
  `{ plans, subscriptions }`; `migrate-subscriptions.mjs --file …` — plans
  upsert-by-`code` (seed's free/pro/premium keep their ids); one subscription
  per business, newest wins.
- `export-promotions.mjs` → `production-promotions.json` `{ products, campaigns }`;
  `migrate-promotions.mjs --file …` — products upsert-by-`code`; campaigns
  resolve business + product; `budget → budget_zar`; `post_id` /
  `music_preferences` dropped. **Legacy `Promotion` is NOT migrated** by this
  script (decision P4 governs what happens to it).

**Reconciliation:** `reconcile-verification.mjs` (+ `--orphans`),
`reconcile-bookings.mjs`, `reconcile-subscriptions.mjs`,
`reconcile-promotions.mjs` (all read-only).

**Exact commands**

```bash
# EXPORT (all four exporters exist)
# STAGING (proven):
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> node scripts/migration/export-verification.mjs   --out staging-verification.json
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> node scripts/migration/export-bookings.mjs        --out staging-bookings.json
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> node scripts/migration/export-subscriptions.mjs   --out staging-subscriptions.json
BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<token> node scripts/migration/export-promotions.mjs      --out staging-promotions.json
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION

# DRY RUN + APPLY
# STAGING (proven):
MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/migration/migrate-verification.mjs   --file staging-verification.json          # dry run
… node scripts/migration/migrate-verification.mjs   --file staging-verification.json --apply
… node scripts/migration/migrate-verification.mjs   --file staging-verification.json --orphans
… node scripts/migration/migrate-bookings.mjs       --file staging-bookings.json              # dry run
… node scripts/migration/migrate-bookings.mjs       --file staging-bookings.json --apply
… node scripts/migration/migrate-subscriptions.mjs  --file staging-subscriptions.json         # dry run
… node scripts/migration/migrate-subscriptions.mjs  --file staging-subscriptions.json --apply
… node scripts/migration/migrate-promotions.mjs     --file staging-promotions.json            # dry run
… node scripts/migration/migrate-promotions.mjs     --file staging-promotions.json --apply
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```

**Pre-flight checks**
- [ ] `submitVerificationDocument` + `viewVerificationDoc` Edge Functions
      deployed.
- [ ] `subscription_plans` seed present in production (free / pro / premium);
      `promotion_products` seed present (`boost_event` / `feature_venue` /
      `city_takeover`).
- [ ] P4 decision recorded (what happens to legacy `Promotion`).
- [ ] Verification dry run reports the `skipped(download-failed)` count (must be
      0 or explicitly accepted — a failed file download creates no row).

**Database checks**
- [ ] `count(*)` for `verification_documents` / `bookings` /
      `business_subscriptions` / `campaigns` == migrated; ids preserved.
- [ ] One open `verification_requests` per business, carrying the newest
      `application_id`.
- [ ] Every `verification` bucket object sits under `verification/{uploaded_by}/`.
- [ ] `bookings.reference` unique across **all** rows.
- [ ] One `business_subscriptions` row per business.
- [ ] `campaigns.budget_zar` populated; `campaigns` private (member/admin RLS).
- [ ] All four `reconcile-*` scripts clean; `reconcile-verification.mjs
      --orphans` shows no unexpected objects.

**Application smoke tests**
- [ ] Business owner: upload a verification document (`DocUpload` →
      `submitVerificationDocument` Edge Function) → row created, file in the
      private bucket.
- [ ] `/admin` AdminBusinessApps groups the document under the correct
      application; clicking it → `viewVerificationDoc` → a 300 s signed URL
      resolves.
- [ ] Anon / a different user **cannot** fetch the private object (`400` / `[]`).
- [ ] `BizBookings`: add a booking → `201`; confirm → `200`; `date`/`time`
      render normalised; generated `VB-MIG-…` refs from the migration display.
- [ ] Anon + a second business owner see `[]` for someone else's bookings.
- [ ] `BizSubscription`: 3 plans render sorted by `sort_order`; "Choose Pro" →
      `201` (`status='requested'`); "Switch to Premium" → `200`.
- [ ] Non-admin cannot update a plan; admin can.
- [ ] `BizPromotions` / `AdminCampaigns`: create a campaign → status clamped to
      `draft`; a member cannot self-`active`; admin can review → `active` +
      `admin_feedback`.
- [ ] `VenueProfile` "Offers" tab: behaviour matches the P4 decision (empty and
      accepted, or the tab removed, or a real offers feature).

**Browser verification checklist**
- [ ] Reads for all four domains 2xx; `campaigns` never leak `budget_zar` /
      `admin_feedback` to a non-member.
- [ ] Verification file access only via the signed-URL Edge Function.
- [ ] No console errors on `/verification`, `/admin`, `BizBookings`,
      `BizSubscription`, `BizPromotions`.

**Minimum soak:** 24 h.

**Success criteria:** all four domains render + write correctly; verification
files are private; admin review flows work; the Offers-tab decision is
implemented.

**Rollback procedure:** unset the four flags (+ `tonight`) → rebuild → deploy.

**Rollback limitations:** rows created in-window are Supabase-only (IDs
preserved). Verification files uploaded in-window → orphaned private-bucket
objects on rollback. Coin/ledger untouched (that's Batch 7).

**In-window data-drift handling:** snapshot the four tables + the `verification`
bucket `where created_at > <flip>`; replay or accept.

**Write freeze required?** No.

---

### Batch 9 — tonight

**Prerequisites**
- Batches 1–8 enabled and soaked (tonight composes `venues`, `events`,
  `event_artists`, `artists`, `posts`, `checkins`).

**Flags enabled after this batch:** `+ VITE_BACKEND_tonight` — **all 18 domains
now on Supabase.** `DEFAULT_PROVIDER` still `'base44'` (it stays that way; it's
now moot but remains the documented default and the universal fallback).

**Provider before:** tonight → base44
**Provider after:** tonight → supabase

**Production data that must already exist:** nothing of its own — `tonight` has
no table, no entity, no data. `getTonightFeed` is pure orchestration of the six
already-migrated source lists.

**Migration scripts:** **none.** There is no `export-tonight` / `migrate-tonight`
and there never will be.

**Reconciliation:** none (the source domains' reconciliation covers it).

**Exact commands:** none — this batch is a flag flip + build + deploy only.

**Pre-flight checks**
- [ ] Batches 3–7 all green and soaked.
- [ ] `src/lib/tonight.js` unchanged (ranking stays client-side).

**Database checks:** none.

**Application smoke tests**
- [ ] Home renders every rail from Supabase: Live Now, Starting Soon, Trending
      Tonight, Most Checked-In, People Are Posting, DJs Playing Tonight, Tables
      Available.
- [ ] Ranking order is sensible (LIVE above STARTING_SOON; sponsored flagged +
      capped).
- [ ] City switcher filters correctly; "locate me" distance sorting works.
- [ ] An event starting after local midnight (Africa/Johannesburg) is correctly
      excluded from "tonight".
- [ ] Empty states render when a rail has nothing.
- [ ] The error fallback ("Couldn't load tonight's nightlife" + retry) shows if
      the feed throws.

**Browser verification checklist**
- [ ] Exactly six source queries fire on Home load, against
      `<prod-supabase>/rest/v1/{venues,events,event_artists,artists,posts,check_ins}`
      with the expected order tokens + limits (`-vibe_score`/60,
      `-start_at`/80, `-created_at`/120, `-follower_count`/40,
      `status=active&-created_at`/24, `-created_at`/100), all 2xx.
- [ ] No console errors on Home.
- [ ] No `media.base44.com` requests (P6).

**Minimum soak:** 12–24 h.

**Success criteria:** Home works end-to-end on Supabase; ranking correct; no
error spike. **Migration complete.**

**Rollback procedure:** unset `VITE_BACKEND_tonight` → rebuild → deploy.
Instant, zero data risk.

**Rollback limitations:** none.

**In-window data-drift handling:** none (no writes).

**Write freeze required?** No.

---

## 6. Post-cutover verification (after Batch 9)

- [ ] `activeBackends()` (dev console or a diagnostic route) shows all 18 domains
      → `supabase`.
- [ ] Full local gate green on the deployed commit (§1).
- [ ] 48 h of production monitoring with no elevated error rate on any domain.
- [ ] A full walkthrough of the "minimum flows" list (below) by a real user on
      production.
- [ ] Zero `service_role` / DB-URL strings in the deployed bundle
      (`grep -rE "service_role|SERVICE_ROLE_KEY|SUPABASE_DB_URL" dist/` → empty).
- [ ] No requests to `*.base44.com` in a full session (analytics stripped P5,
      media re-homed P6, MCP route resolved P8).
- [ ] Base44 project can be put in read-only / archived (do **not** delete for at
      least 30 days — it is the rollback target).

**Minimum production flows to verify:**
1. Fresh signup → confirm/verify → onboarding → Home.
2. Existing user recovery-link → set password → login.
3. Google OAuth sign-in.
4. Home / Discover / Events / Venues / a venue / an event / an artist page.
5. Create a post + comment + like; check in at a venue (+10, replay 0).
6. Business: register → create venue → create event → add DJ → take a booking →
   choose a subscription → create a campaign → review it as admin.
7. Verification: upload a doc → admin views it via a signed URL.
8. Admin dashboard: users, featured, plans, campaigns, verifications.
9. Role-gated deep links (`/business`, `/admin`, `/artist/dashboard`).
10. Zero console errors; no broken images.

---

## 7. Incident / rollback checklist (any batch)

When something is wrong after a flag flip:

1. **Assess severity.** Data corruption or auth lockout → roll back now. Cosmetic
   / single-flow → consider a forward fix first.
2. **Roll back the batch:**
   - In the hosting environment, unset every `VITE_BACKEND_<domain>` flag for
     this batch **and every later batch**.
   - Trigger a production build.
   - Deploy.
   - Confirm `activeBackends()` shows those domains back on `base44`.
3. **Confirm Base44 is serving** — run the affected smoke tests against Base44.
4. **Capture drift:** snapshot every Supabase table this batch touched for
   `created_at`/`updated_at` > the flag-flip timestamp. Store it; decide
   replay-vs-accept later.
5. **For Batch 1 (auth):** send the "if you can't log in, use <fallback> / contact
   support" comms to users who signed up or reset in the window.
6. **For Batch 7 (checkins/rewards):** do **not** touch the reward ledger.
   Reconcile coin balances with affected users manually or via a one-time
   communicated adjustment.
7. **Root-cause** on staging before re-attempting. Re-migration is idempotent
   (preserved ids) so a clean re-run after a fix is safe.
8. **Never** change `DEFAULT_PROVIDER` as part of an incident response.

---

## 8. Quick reference

| Item | Value |
|---|---|
| Global default | `DEFAULT_PROVIDER = 'base44'` (`src/services/_backend.ts`) — unchanged throughout |
| Flag form | `VITE_BACKEND_<domain>=supabase` (build-time; anything else = Base44) |
| Domains (18) | auth, profiles, venues, events, tonight, artists, posts, comments, follows, reviews, checkins, rewards, businesses, subscriptions, promotions, bookings, storage, verification |
| Migrations | `0001–0019` (+ `0020` for P7 before Batch 7) |
| Edge Functions (9) | updateMyProfile, deactivateMyAccount, createVenue, respondEventArtist, respondStaffAssociation, awardCheckInCoins, viewVerificationDoc, createBusinessApplication, submitVerificationDocument |
| Storage buckets (3) | `uploads` (public, owner-write), `media` (public, service-write-only), `verification` (private) |
| Migration gate | `MIGRATION_TARGET ∈ {local, staging}` today; production path = task **P1** |
| Exporters present | users, bookings, business-applications, promotions, subscriptions, verification |
| Exporters (12, all present) | users, venues, events, artists, social, content, engagement, business-applications, verification, bookings, subscriptions, promotions |
| Rollback | unset flags → rebuild → redeploy |
| One-way risk | Batch 1 (auth) |
| Irreversible-writes risk | Batch 7 (coin ledger) → short write freeze |
