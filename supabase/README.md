# VIBES — Supabase

The database layer, its Row-Level Security, the Edge Functions, and the security
test suite. Base44 is still the **default** backend (`DEFAULT_PROVIDER = 'base44'`
in `src/services/_backend.ts`); every domain also has a Supabase provider, opted
in per-build with `VITE_BACKEND_<domain>=supabase`. See
[`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) for the seam, and
[`docs/STAGING-SETUP.md`](../docs/STAGING-SETUP.md) /
[`docs/PRODUCTION-SETUP.md`](../docs/PRODUCTION-SETUP.md) for standing up a hosted
project.

## What's here

```
supabase/
  config.toml            local stack config (project_id = "vibes", PG 17)
  seed.sql               CATALOG data only (subscription_plans, promotion_products) — no users
  migrations/            0001 … 0019, deterministic order by numeric prefix
  functions/             9 Deno Edge Functions + _shared/ (the only place the service-role key runs)
  tests/rls/             RLS / policy probe suite (runs on pglite, no Docker)
```

## Migration order (deterministic)

| #    | file                             | contents |
|------|----------------------------------|----------|
| 0001 | extensions.sql                   | notes only — `gen_random_uuid()` is core; geo deferred |
| 0002 | enums.sql                        | 26 controlled-vocabulary enums |
| 0003 | utility.sql                      | `set_updated_at()`, `is_privileged_writer()` (base) |
| 0004 | identity.sql                     | `profiles`, `user_roles`, `profiles_public`, `handle_new_user` trigger |
| 0005 | business.sql                     | `businesses`, `business_members`, `business_applications` |
| 0006 | venues.sql                       | `venues` (+ closes `business_applications.venue_id` FK) |
| 0007 | events.sql                       | `events` |
| 0008 | pro_profiles.sql                 | `artists`, `promoter_profiles`, `staff_profiles`, `event_artists` |
| 0009 | social.sql                       | `posts`, `comments`, `likes`, `follows`, `reviews` |
| 0010 | engagement.sql                   | `check_ins`, `reward_ledger` |
| 0011 | commerce.sql                     | `subscription_plans`, `promotion_products`, `business_subscriptions`, `campaigns`, `bookings` |
| 0012 | verification.sql                 | `verification_requests`, `verification_documents`, `owns_verification_subject()` |
| 0013 | moderation_audit.sql             | `moderation_actions`, `audit_logs` |
| 0014 | helpers.sql                      | `is_admin()`, `is_moderator()`, `business_member_of()`, `owns_venue()`, `is_privileged_writer()` (final) |
| 0015 | guards.sql                       | BEFORE UPDATE/DELETE protected-column + append-only triggers |
| 0016 | grants.sql                       | table/function privileges for `anon` / `authenticated` / `service_role` |
| 0017 | rls.sql                          | `enable row level security` on every table + all policies |
| 0018 | storage.sql                      | 3 buckets (`uploads`, `media`, `verification`) + `storage.objects` policies + `storage_path_is_safe()` + `promoter_profiles.photo_path` |
| 0019 | verification_application_link.sql | additive `verification_requests.application_id` FK → `business_applications(id)` + index |

## Edge Functions

`functions/<name>/index.ts`, sharing `_shared/{http,auth,business}.ts`. All 9 are
`verify_jwt = false` — each verifies its own bearer token via GoTrue and owns its
401. `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are
platform-injected. Details + deploy commands: [`functions/README.md`](functions/README.md)
and [`docs/STAGING-SETUP.md` §9](../docs/STAGING-SETUP.md).

`updateMyProfile` · `deactivateMyAccount` · `createVenue` · `respondEventArtist` ·
`respondStaffAssociation` · `awardCheckInCoins` · `viewVerificationDoc` ·
`createBusinessApplication` · `submitVerificationDocument`

## Local stack (requires Docker Desktop)

```bash
# from repo root
npx supabase start          # Postgres + Auth + Storage + Edge Runtime + Studio on :54321-54324
npx supabase db reset       # drops, re-runs 0001..0019 in order, then loads seed.sql
npx supabase db lint        # static checks against the running db
npx supabase stop
```

`supabase db reset` is the reproducibility check: it must apply the whole set
from scratch and load `seed.sql` with no errors. Staging and production get the
**same** files via `npx supabase db push`.

## Security test suite (no Docker needed)

```bash
npm run test:rls
```

Spins up an in-process Postgres (`@electric-sql/pglite`), applies
`tests/rls/_shim.sql` (a test-only `auth` schema + the `anon` / `authenticated` /
`service_role` roles that real Supabase provides), then every migration in order,
then `tests/rls/_seed.sql` fixtures. Each test runs a single statement in a
transaction as a specific role (`set local role …` + a JWT-claims GUC that
`auth.uid()` reads) and asserts the policy/trigger outcome.

`_shim.sql` and `_seed.sql` are **test-only** and never run against real Supabase.
