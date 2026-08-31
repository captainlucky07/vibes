# VIBES Edge Functions

Deno / Supabase Edge Functions. Nothing here is bundled into the browser app —
these run server-side and are the **only** place the service-role key is used.

| Function | Step | Mirrors (Base44) | Purpose |
|---|---|---|---|
| `updateMyProfile` | 6b | `functions/updateMyProfile.js` | a user edits their OWN profile — whitelisted descriptive fields only (`avatar_url` host-stripped to a Storage path since Step 13) |
| `deactivateMyAccount` | 6b | `functions/deactivateMyAccount.js` | a user soft-deactivates their OWN account (`status → 'deactivated'`) |
| `createVenue` | 7 | `Venue.create` + business bootstrap | a user creates a venue; the function gets-or-creates the business it must belong to (`logo_url` / `cover_url` / `photos` host-stripped to Storage paths since Step 13) |
| `respondEventArtist` | 9 | `functions/respondEventArtist.js` | the artist confirms / declines a lineup booking |
| `respondStaffAssociation` | 9 | `functions/respondStaffAssociation.js` | a venue owner approves / rejects a staff → venue association |
| `awardCheckInCoins` | 12 | `functions/awardCheckInCoins.js` | validates + records a check-in and the atomic coin award |
| `viewVerificationDoc` | 13 | `functions/viewVerificationDoc.js` | admin-only: exchange a document id for a 300 s signed URL into the private `verification` bucket |

`_shared/` — `http.ts` (CORS + JSON helpers), `auth.ts` (`resolveCaller` +
`serviceClient`).

## Why these exist

`public.profiles` UPDATE is `is_admin()`-only at the RLS layer (migration 0017)
and `guard_profiles` (0015) blocks `status` / `coin_balance` / `is_verified` for
non-privileged writers — a normal client cannot self-write its profile.
`public.businesses` has NO client INSERT policy and `venues.business_id` is NOT
NULL — a client cannot bootstrap the business a venue needs. These functions are
the sanctioned server-side write path for exactly those gaps, the same role the
Base44 functions play. **No RLS policy or trigger was changed for Step 6b or 7.**

## Security model

- The caller is identified **only** from the verified `Authorization: Bearer`
  token (GoTrue `getUser`). A client-supplied `user_id` / `id` is never trusted —
  the write is always `.eq('id', caller.id)`.
- `verify_jwt = false` in `config.toml`: each function owns its own 401 (clean
  JSON), after cryptographically verifying the token itself. Unauthenticated /
  anon-only / forged requests are rejected.
- `updateMyProfile` re-applies the exact Base44 field whitelist
  (`display_name, username, phone, date_of_birth, city, bio, avatar_url,
  music_tastes, nightlife_interests, budget_preference, lat, lng, primary_role`;
  `primary_role ∈ {user,business,dj,promoter,staff}`). A patch with no permitted
  field → 400. `avatar_url` is written to the `avatar_path` column.
- `deactivateMyAccount` sets only `status='deactivated'` + `deactivation_reason`
  (trimmed to 500 chars).
- `createVenue` whitelists descriptive venue fields only (`name, type, city,
  address, lat, lng, timezone, description, logo_url→logo_path,
  cover_url→cover_path, photos, music_genres, hours, phone, email, social_links`;
  `type ∈ {club,lounge,restaurant,bar}`; `name` + `city` required). `verified` /
  `verification_type` / `featured` / `subscription_tier` / `business_id` /
  `owner_id` / `id` are never accepted. It gets-or-creates ONE business per
  caller (the caller becomes a `business_owner` member) and inserts the venue
  under it.
- The service-role key comes from the platform-injected `SUPABASE_SERVICE_ROLE_KEY`
  env var and never leaves the function.

## Local

`npx supabase start` serves these automatically at
`http://127.0.0.1:54321/functions/v1/<name>`. Tests: `npm run test:functions`
(auto-skips if the stack is down).

## Deploy (staging)

```bash
supabase functions deploy \
  updateMyProfile deactivateMyAccount createVenue \
  respondEventArtist respondStaffAssociation awardCheckInCoins viewVerificationDoc \
  --project-ref <staging-ref>
```

`SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are provided by
the platform — no manual secret configuration needed.
