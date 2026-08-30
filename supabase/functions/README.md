# VIBES Edge Functions

Deno / Supabase Edge Functions. Nothing here is bundled into the browser app —
these run server-side and are the **only** place the service-role key is used.

| Function | Mirrors (Base44) | Purpose |
|---|---|---|
| `updateMyProfile` | `functions/updateMyProfile.js` | a user edits their OWN profile — whitelisted descriptive fields only |
| `deactivateMyAccount` | `functions/deactivateMyAccount.js` | a user soft-deactivates their OWN account (`status → 'deactivated'`) |

`_shared/` — `http.ts` (CORS + JSON helpers), `auth.ts` (`resolveCaller` +
`serviceClient`).

## Why these exist

`public.profiles` UPDATE is `is_admin()`-only at the RLS layer (migration 0017)
and `guard_profiles` (0015) blocks `status` / `coin_balance` / `is_verified` for
non-privileged writers. A normal client therefore cannot self-write its profile.
These functions are the sanctioned server-side write path — the same role the
Base44 functions play. **No RLS policy or trigger was changed for Step 6b.**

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
- The service-role key comes from the platform-injected `SUPABASE_SERVICE_ROLE_KEY`
  env var and never leaves the function.

## Local

`npx supabase start` serves these automatically at
`http://127.0.0.1:54321/functions/v1/<name>`. Tests: `npm run test:functions`
(auto-skips if the stack is down).

## Deploy (staging)

```bash
supabase functions deploy updateMyProfile deactivateMyAccount --project-ref <staging-ref>
```

`SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are provided by
the platform — no manual secret configuration needed.
