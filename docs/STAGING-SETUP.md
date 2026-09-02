# VIBES — Staging Environment Setup

> **Purpose:** stand up a real, hosted environment that runs the *whole* VIBES
> app on Supabase so it can be exercised end-to-end **before** any production
> cutover. Nothing here touches production.
>
> **Status when written:** HEAD `dc5840c` → this commit. Migrations `0001–0019`.
> No hosted Supabase project, no GitHub remote, no Vercel project exist yet —
> this document is the repeatable procedure to create them.
>
> **Companions:** [`docs/PRODUCTION-SETUP.md`](PRODUCTION-SETUP.md) (the
> production target — staging is its dry run), [`docs/CUTOVER-RUNBOOK.md`](CUTOVER-RUNBOOK.md)
> (the batch-by-batch flag flips, first proven here on staging),
> [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), [`scripts/migration/README.md`](../scripts/migration/README.md),
> [`.env.example`](../.env.example).

---

## 0. Target architecture

```
   GitHub repo  ──push──▶  Vercel (staging project)  ──build──▶  static SPA (dist/)
                                     │
                                     ▼  VITE_SUPABASE_URL / _ANON_KEY / VITE_BACKEND_*
                          Supabase STAGING project
                          (Postgres + Auth + Storage + 9 Edge Functions,
                           migrations 0001–0019, RLS enforced)
```

- The SPA is a plain Vite build (`npm run build` → `dist/`). No SSR, no server.
- `DEFAULT_PROVIDER` stays `'base44'` in the code. Staging opts individual
  domains into Supabase with `VITE_BACKEND_<domain>=supabase` build-time flags
  (set in Vercel), added in the dependency order from `CUTOVER-RUNBOOK.md`.
- Base44 providers and `_base44.ts` plumbing are **untouched** — a domain with
  its flag unset still runs on Base44 on staging exactly as in production.

---

## 1. Current repository state (Part A inspection — 2026-09-02)

| # | Item | Finding |
|---|---|---|
| 1 | Git branch / status | `master`, clean working tree |
| 2 | Current commit | `dc5840c` — `docs: add production cutover plan` |
| 3 | `.env.example` | present; rewritten by this step with an explicit client/server split + staging section |
| 4 | `VITE_BACKEND_*` flags | 18 domains defined in `src/services/_backend.ts`; **all unset** (no `.env*` file sets any) |
| 5 | `DEFAULT_PROVIDER` | `'base44'` (`src/services/_backend.ts:38`) — unchanged |
| 6 | Supabase config | `supabase/config.toml` (`project_id = "vibes"`, PG 17); `migrations/` `0001–0019`; `functions/` (9 + `_shared`); `seed.sql` (catalog only); `tests/rls/` |
| 7 | Migration tooling | `scripts/migration/` — `migrate-*` / `export-*` scripts + `lib/`. `MIGRATION_TARGET ∈ {local, staging}` hard gate in `lib/config.mjs`. **All 12 exporters now exist** — `venues`, `events`, `artists`, `social`, `content`, `engagement` added in Step 22 (`lib/export-base44.mjs` + `__tests__/exporters.test.mjs`, 32 tests); the exporters also refuse `MIGRATION_TARGET=production`. |
| 8 | Edge Functions | 9: `updateMyProfile`, `deactivateMyAccount`, `createVenue`, `respondEventArtist`, `respondStaffAssociation`, `awardCheckInCoins`, `viewVerificationDoc`, `createBusinessApplication`, `submitVerificationDocument`. All `verify_jwt = false` (self-verify). |
| 9 | Storage buckets | 3, defined by `INSERT` in `migrations/0018_storage.sql`: `uploads` (public), `media` (public, service-write-only), `verification` (private) |
| 10 | Auth config | `config.toml [auth]`: local `site_url = http://127.0.0.1:3000`, localhost redirect URLs, `enable_confirmations = false`, `minimum_password_length = 6`, `[auth.external.google] enabled = false` (reads `env(SUPABASE_AUTH_GOOGLE_*)`), no SMTP (local mailpit) |
| 11 | Deployment config | **none** — no `vercel.json` (added by this step), no `netlify.toml`, no Dockerfile. `base44/config.jsonc` describes Base44's own hosting only |
| 12 | GitHub remote | **none** (`git remote -v` empty) |
| 13 | Vercel config | **none** before this step; `vercel.json` added by this step |
| 14 | Existing staging config | **none** — no `.env.staging*`, no staging branch, nothing tracked matching `staging`/`deploy`/`vercel` |

---

## 2. What this commit adds (repository side)

| File | Change | Why |
|---|---|---|
| `vercel.json` | **new** — `framework: vite`, `buildCommand: npm run build`, `outputDirectory: dist`, SPA rewrite `/(.*) → /index.html` | Vercel needs the SPA fallback or every deep link / refresh 404s |
| `.env.example` | rewritten — explicit CLIENT-SAFE vs SERVER/SECRET split, staging URLs, "what goes where on Vercel" section | Part D: document every staging variable without leaking a secret |
| `docs/STAGING-SETUP.md` | **new** (this file) | the repeatable procedure + checklist |
| `docs/PRODUCTION-SETUP.md` | +1 pointer to this doc | staging is the production sequence's dry run |
| `supabase/README.md` | `0001…0017` → `0001…0019`; note that `functions/` + storage buckets now exist | it was written at Step 1–2 and is stale |

**Not changed:** `src/**` (no provider, flag, or component change), `supabase/config.toml`,
`supabase/migrations/**`, `supabase/functions/**`, `.github/workflows/ci.yml`,
`DEFAULT_PROVIDER`, any `VITE_BACKEND_*` value.

**Nothing here deploys anything.** Everything below is a manual procedure the
operator runs once, with their own credentials.

---

## 3. Supabase staging project (Part C)

> Requires: a Supabase account, the Supabase CLI (`npm i -g supabase` or
> `npx supabase`), Docker only for the *local* stack (not for the hosted
> project). **Do NOT create a production project.**

### 3.1 Create + link the staging project
1. In the Supabase dashboard, **New project** → name `vibes-staging`, region
   closest to the user base (Africa/Johannesburg users → nearest EU region),
   strong DB password (store in a password manager).
2. Record from **Project Settings → API**:
   - Project URL: `https://<staging-ref>.supabase.co`
   - `anon` / publishable key (client-safe)
   - `service_role` key (SERVER-ONLY — never in Vercel, never committed)
3. Locally:
   ```bash
   export SUPABASE_PROJECT_REF_STAGING=<staging-ref>
   npx supabase login                      # opens a browser, one-time
   npx supabase link --project-ref "$SUPABASE_PROJECT_REF_STAGING"
   ```
   `link` will ask for the DB password.

### 3.2 Apply migrations 0001–0019
```bash
npx supabase db push        # applies supabase/migrations/0001 … 0019 in order
npx supabase migration list # every row should show as applied both sides
```
- This is the **same file set** used locally and in CI — no staging-specific
  migrations.
- `seed.sql` (catalog: `subscription_plans` free/pro/premium,
  `promotion_products` boost_event/feature_venue/city_takeover) is **not** run by
  `db push`. Load it once:
  ```bash
  psql "$SUPABASE_DB_URL" -f supabase/seed.sql       # SUPABASE_DB_URL from Project Settings → Database
  ```
  (or paste `supabase/seed.sql` into the dashboard SQL editor). The Batch-8
  migration also upserts these by `code`, so either order is fine.

### 3.3 Deploy the 9 Edge Functions
```bash
npx supabase functions deploy updateMyProfile deactivateMyAccount createVenue \
  respondEventArtist respondStaffAssociation awardCheckInCoins viewVerificationDoc \
  createBusinessApplication submitVerificationDocument
```
- `config.toml` sets `verify_jwt = false` for all 9. Push that setting:
  ```bash
  npx supabase functions deploy   # picks up per-function config
  # or, if pushing broader config: npx supabase config push   (see the OAuth caveat in §7)
  ```
- `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are
  **auto-injected** by the platform into every deployed function — no
  `supabase secrets set` needed for staging.
- Verify each: `curl -s -o /dev/null -w '%{http_code}\n' -XPOST \
  https://<staging-ref>.supabase.co/functions/v1/createVenue -H 'content-type: application/json' -d '{}'`
  → **`401`** (the function verified there was no bearer token and owned the
  response). Repeat for all 9 names.

### 3.4 Storage buckets (3)
The `0018` migration `INSERT`s the bucket rows, so `db push` (§3.2) creates them.
Verify in **Storage** (dashboard) or SQL:
```sql
select id, public, file_size_limit from storage.buckets order by id;
-- expect: media (public,52428800), uploads (public,26214400), verification (private,26214400)
```
See §10 for the policy verification.

### 3.5 Auth configuration (dashboard — do NOT rely on `config.toml` for the hosted project)
**Authentication → URL Configuration:**
- Site URL: `https://<vercel-staging-domain>` (fill in after §4)
- Redirect URLs: `https://<vercel-staging-domain>/**`
  (covers `/`, `/reset-password`, `/set-new-password`, and OAuth returns to any route)

**Authentication → Sign In / Providers → Email:**
- Enable email provider.
- Confirm email: **ON** for staging (test the confirm→login flow — decision #12).
- Minimum password length: 8 (recommended; local is 6).

> `supabase/config.toml` governs the **local** stack only. Do not push it to the
> hosted project for auth — `[auth.external.google] enabled = false` in the file
> would disable Google on staging. Configure hosted auth in the dashboard.

### 3.6 Google OAuth — see §7.

### 3.7 Email / SMTP — see §8.

### 3.8 Verify RLS
```bash
npm run test:rls            # 293 pglite assertions — same policies as the hosted project
```
Against the hosted DB (SQL editor):
```sql
-- every public table has RLS on
select relname from pg_class
where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity;
-- expect: 0 rows

-- no table without a policy
select c.relname from pg_class c
where c.relnamespace='public'::regnamespace and c.relkind='r'
  and not exists (select 1 from pg_policy p where p.polrelid=c.oid);
-- expect: 0 rows

-- USING(true) only on SELECT of public discovery tables; no WITH CHECK(true) anywhere
select c.relname, p.polname, p.polcmd,
       pg_get_expr(p.polqual,p.polrelid) as using_expr,
       pg_get_expr(p.polwithcheck,p.polrelid) as check_expr
from pg_policy p join pg_class c on c.oid=p.polrelid
where c.relnamespace='public'::regnamespace
  and (pg_get_expr(p.polqual,p.polrelid)='true' or pg_get_expr(p.polwithcheck,p.polrelid)='true');
-- expect: 10 rows, all polcmd='r' (SELECT), all check_expr NULL
```

### 3.9 Verify storage policies — see §10.

### 3.10 Verify functions / triggers
```sql
-- 6 SECURITY DEFINER helpers, all search_path-pinned
select proname, prosecdef, proconfig from pg_proc
where pronamespace='public'::regnamespace and prosecdef order by proname;
-- expect: business_member_of, handle_new_user, is_admin, is_moderator,
--         owns_venue, owns_verification_subject — each proconfig = {search_path=public}

-- guard + utility triggers present
select tgname, tgrelid::regclass from pg_trigger
where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='public'::regnamespace)
order by 2, 1;
-- expect ~36 rows incl. guard_profiles/guard_venues/guard_events/guard_ledger_immutable/
--        handle_new_user/set_updated_at/set_checkin_local_day
```
Also run the full stack-backed gate against the local stack seeded from these
migrations (it exercises the same schema):
```bash
npx supabase start && npx supabase db reset
npm run test:auth && npm run test:profiles && ... && npm run test:migration   # see §M
```

---

## 4. Vercel staging deployment (Part F)

> Requires: a Vercel account and the GitHub repo connected (§5). If GitHub is not
> connected, you can still deploy with the Vercel CLI from a local checkout
> (`npx vercel` → `npx vercel --prod` for the staging project) — but Git
> integration is strongly preferred for reproducibility.

### 4.1 Project settings
| Setting | Value | Source |
|---|---|---|
| Framework preset | **Vite** | auto-detected; also pinned in `vercel.json` |
| Build command | `npm run build` | `vercel.json` / `package.json` |
| Output directory | `dist` | `vercel.json` |
| Install command | `npm ci` | auto (a `package-lock.json` is committed) |
| Node.js version | **22.x** | Vercel **Project Settings → General → Node.js Version** (Vercel does not read `.nvmrc`; set it here to match) |
| Root directory | repo root | — |

### 4.2 SPA routing
`vercel.json` rewrites every unmatched path to `/index.html`. Vercel serves real
files (`/assets/*.js`, `/favicon.svg`, `/manifest.webmanifest`) from the
filesystem *before* applying rewrites, so hashed assets are unaffected and only
client-router paths (`/discover`, `/venue/:id`, …) fall through to the SPA.

### 4.3 Environment variables (Vercel → Settings → Environment Variables)
Apply to **Preview** and **Production** of the *staging* Vercel project.
**Client-safe only:**

| Var | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<staging-ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the staging project's anon / publishable key |
| `VITE_BACKEND_<domain>` | `supabase` — **only** for domains being tested; add in the batch order from `CUTOVER-RUNBOOK.md` §2. For a full-app staging test, set all 18. |
| `VITE_BASE44_APP_ID` | leave **blank** (a full-Supabase staging build needs no Base44 app id) |

**Never** put `SUPABASE_SERVICE_ROLE_KEY`, a DB URL, or any secret in Vercel.

### 4.4 Staging branch / environment strategy
- **Option A (recommended):** a dedicated Vercel project connected to the repo's
  `master` branch, with all `VITE_BACKEND_*` flags set. Every push redeploys
  staging. This is the "run the whole app on Supabase" environment.
- **Option B:** a long-lived `staging` branch; the Vercel project builds that
  branch. Use if you want `master` builds to stay Base44-only.
- Either way this is **separate** from any future production Vercel project.

### 4.5 Deploy + verify the build
1. Push to the connected branch (or `npx vercel --prod` for the CLI path).
2. Vercel runs `npm ci` → `npm run build` → publishes `dist/`.
3. Open the deployment URL. Expect the `/login` page (the whole app is
   auth-gated — `App.jsx` wraps every route except the auth pages in
   `ProtectedRoute`).
4. Hard-refresh a deep link (`/discover`) → still renders (SPA rewrite works).
5. DevTools → Network: JS/CSS 200 from the Vercel CDN; the first Supabase call
   (`/auth/v1/…` or `/rest/v1/…`) points at `<staging-ref>.supabase.co`.
6. `grep` the deployed bundle for leaks (from a local `npm run build`):
   `grep -rE "service_role|SERVICE_ROLE_KEY|SUPABASE_DB_URL" dist/` → empty.

---

## 5. GitHub / CI (Part E)

**There is no Git remote today.** This step does not create one and needs no
credentials from you.

Repository side (already done / done here):
- `.github/workflows/ci.yml` exists and is complete — two Linux jobs: `checks`
  (lint, `typecheck:services`, `npm test`, `test:rls`, `build`) and `supabase`
  (real stack, `db lint`, all 18 domain suites, `test:functions`,
  `test:migration`). **No repository secrets required.**
- `vercel.json` added — Vercel Git integration needs no workflow change (Vercel
  builds on push itself).

Manual steps (you, later — all reversible):
1. Create a **private** GitHub repo. Do not make it public (history contains the
   public Supabase demo anon JWT only, but keep it private regardless).
2. `git remote add origin <url>` → `git push -u origin master`.
3. Confirm the `CI` workflow runs green on the push.
4. Branch protection on `master`: require the `CI` check.
5. In Vercel, **Import Project** → the GitHub repo → configure per §4.
6. (Optional) gate Vercel deploys on the GitHub `CI` check
   (Vercel → Git → "Only deploy when checks pass").

No CI `deploy` job is added — Vercel's Git integration is the deploy mechanism.
If you later want CI-driven deploys instead, that is a separate change requiring
`VERCEL_TOKEN` / `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` repo secrets.

---

## 6. Environment variables (Part D)

Authoritative list: [`.env.example`](../.env.example) (rewritten by this commit
with the client/server split).

**Client-safe (`VITE_*`) — Vercel env + local `.env.local`:**
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_BACKEND_<domain>` (×18),
`VITE_BASE44_APP_ID` (blank for staging).

**Server / secret — Supabase dashboard, Edge Function env (auto), or the
migration CLI shell / git-ignored `.env.migration`:**
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `SUPABASE_PROJECT_REF_STAGING`,
`SUPABASE_AUTH_GOOGLE_CLIENT_ID`, `SUPABASE_AUTH_GOOGLE_SECRET`, SMTP creds,
`BASE44_ADMIN_TOKEN` (migration export only), `MIGRATION_TARGET=staging`.

`.gitignore` already excludes `.env`, `.env.*` (except `.env.example`),
`.env.migration`, and `scripts/migration/*.json`. **Do not add real values to
any committed file.**

---

## 7. Auth / Google OAuth (Part G)

The auth provider implementation is **unchanged** — `src/services/auth/*` still
resolves to Base44 unless `VITE_BACKEND_auth=supabase`. On staging, with that
flag set, it uses Supabase GoTrue.

### 7.1 Email / password
- Signup: `auth.signUp({ email, password })` → confirmation email (if enabled) →
  `verifyOtp` / link → onboarding.
- Login: `auth.signInWithPassword`.
- Recovery: `auth.resetPasswordForEmail(email, { redirectTo: <origin>/reset-password })`;
  migrated users get `<origin>/set-new-password`.

**Staging config (Supabase dashboard → Authentication):**
- Site URL: `https://<vercel-staging-domain>`
- Redirect URLs: `https://<vercel-staging-domain>/**`
- Email provider enabled; confirmations ON (test it — decision #12).

### 7.2 Google OAuth
`loginWithProvider('google', returnTo)` → `auth.signInWithOAuth({ provider:
'google', options: { redirectTo: <same-origin path> } })`.

**Google Cloud Console (a staging-specific OAuth client — do NOT reuse or modify
any production client):**
1. APIs & Services → Credentials → **Create OAuth client ID** → Web application,
   name `vibes-staging`.
2. **Authorized redirect URI:**
   `https://<staging-ref>.supabase.co/auth/v1/callback`
3. (Optional) Authorized JavaScript origin: `https://<vercel-staging-domain>`
4. Copy the client id + secret.

**Supabase dashboard → Authentication → Sign In / Providers → Google:**
- Enable.
- Client ID + Client Secret from step 4.
- (Skip nonce check is handled server-side by Supabase for the standard flow.)

> Prefer the dashboard over `config.toml` + `supabase config push` for the hosted
> project — a `config push` would apply `[auth.external.google] enabled = false`
> from the committed file and turn Google off. If you must use config-as-code,
> keep a separate, uncommitted staging `config.toml` or flip the value only at
> push time.

### 7.3 Verify (on the deployed staging app)
- Email signup → confirm link resolves to the staging domain → onboarding → Home.
- Logout → login with the same password.
- "Forgot password" → recovery email → `/reset-password` → new password → app.
- "Continue with Google" → Google consent → back to the app, signed in, no
  password prompt.
- No redirect loop, no `403 auth_required` bounce.

---

## 8. Email / SMTP (Part H)

Supabase's built-in email sender is rate-limited and not deliverable for real
use. Staging needs a real SMTP provider for recovery + confirmation emails.

**Do not commit SMTP credentials.** Configure them on the Supabase **staging**
project only.

### 8.1 Choose + verify a provider
Resend / Postmark / SendGrid / SES. Verify the sending domain (SPF + DKIM DNS
records) so mail isn't spam-foldered.

### 8.2 Configure (Supabase dashboard → Authentication → Emails → SMTP Settings)
- Host, port, username, password (the provider's API key), sender email, sender
  name.
- (Optional) customise the recovery / confirmation / magic-link templates.

### 8.3 Rate limits
`[auth.rate_limit] email_sent = 2`/hour by default. Raise it on the staging
project while testing bulk flows, then restore.

### 8.4 Verify
- Trigger one recovery email and one signup-confirmation email.
- Both arrive within a minute and their links resolve to
  `https://<vercel-staging-domain>/…`.

If a real SMTP provider is not available for staging, document that recovery /
confirmation cannot be fully tested and fall back to the dashboard's
**"Generate link"** (Authentication → Users → a user → Send recovery) for manual
one-off testing — but do not sign off the auth batch without a real SMTP test.

---

## 9. Edge Functions inventory (Part I)

All 9 live in `supabase/functions/<name>/index.ts`, share `_shared/{http,auth,business}.ts`,
and are `verify_jwt = false` (each verifies its own `Authorization: Bearer` token
via GoTrue and owns its 401). **Required for a full staging test — deploy all 9.**

| Function | Purpose | Env / secrets | Needed for staging batch | Deploy | Verify |
|---|---|---|---|---|---|
| `updateMyProfile` | user edits own profile (whitelisted fields; `profiles` UPDATE is admin-only RLS) | `SUPABASE_{URL,ANON_KEY,SERVICE_ROLE_KEY}` — **all platform-injected** | 1 (profiles) | `supabase functions deploy updateMyProfile` | anon POST `{}` → 401; authed self-edit in `/settings` → 200 |
| `deactivateMyAccount` | user soft-deactivates own account | injected | 1 | `… deploy deactivateMyAccount` | authed → `status='deactivated'`; only the caller's row |
| `createVenue` | create a venue + bootstrap its business + `business_owner` membership (`businesses` has no client INSERT) | injected | 3 (venues) | `… deploy createVenue` | anon → 401; `BusinessRegister` flow → 201, `business_id` = caller's own |
| `respondEventArtist` | artist confirms/declines a lineup booking (`event_artists` UPDATE gated to `requested_by`) | injected | 4 (events) | `… deploy respondEventArtist` | artist confirms a request → row `status='confirmed'` |
| `respondStaffAssociation` | venue owner approves/rejects a staff→venue association (`guard_staff_assoc`) | injected | 5 (artists) | `… deploy respondStaffAssociation` | owner approves → association + `verification_status` move |
| `awardCheckInCoins` | record a check-in + atomic coin award (`check_ins`/`reward_ledger` have no client write; ledger append-only) | injected | 7 (checkins/rewards) | `… deploy awardCheckInCoins` | check in → +10; replay same venue/day → +0; other venue → +10 |
| `viewVerificationDoc` | admin-only: mint a 300 s signed URL into the private `verification` bucket | injected | 8 (verification) | `… deploy viewVerificationDoc` | admin → signed URL 200; non-admin → 403; anon → 401 |
| `createBusinessApplication` | start a business application + bootstrap business/membership; preserve a Base44 app UUID | injected | 3 (businesses) | `… deploy createBusinessApplication` | one open application per business returned |
| `submitVerificationDocument` | attach a private verification doc to an application (resolve `application_id → business_id`, prove membership, get-or-create the request, validate the uploaded object) | injected | 8 (verification) | `… deploy submitVerificationDocument` | uploader in own `verification/{uid}/` folder → 201; wrong folder → 403 |

Deploy all at once:
```bash
npx supabase functions deploy updateMyProfile deactivateMyAccount createVenue \
  respondEventArtist respondStaffAssociation awardCheckInCoins viewVerificationDoc \
  createBusinessApplication submitVerificationDocument
```
Functions are **not** rewritten in this step. If a staging deploy surfaces a
blocker in a function, that is a separate fix.

---

## 10. Storage (Part J)

Three buckets, created by `migrations/0018_storage.sql` on `db push`. **Do not
migrate legacy Base44 media in this step** — that is `migrate-storage.mjs`, run
during Cutover Batch 2.

| Bucket | Public | Size | MIME | Client write | Read |
|---|---|---|---|---|---|
| `uploads` | yes | 25 MB | png/jpeg/webp/gif, mp4/webm/quicktime | owner only: `(storage.foldername(name))[1] = auth.uid()` + `storage_path_is_safe(name)` | public (`uploads_public_read`) |
| `media` | yes | 50 MB | images + video | **none** — service-role / `migrate-storage.mjs` only (like `check_ins` / `reward_ledger`) | public (`media_public_read`) |
| `verification` | **no** | 25 MB | png/jpeg/webp, pdf | owner insert only; **no update policy** | owner or admin only (`verification_owner_or_admin_read`); real file access = a 300 s signed URL from the admin-only `viewVerificationDoc` function |

### 10.1 Verify policies (SQL editor, hosted staging)
```sql
select policyname, cmd, qual, with_check
from pg_policies where schemaname='storage' and tablename='objects'
order by policyname;
-- expect: uploads_public_read (SELECT), uploads_owner_insert/update/delete,
--         media_public_read (SELECT), verification_owner_or_admin_read,
--         verification_owner_insert, verification_owner_or_admin_delete
```

### 10.2 Verify behaviour (on the deployed app + a REST probe)
- **Public media:** a `media/...` or `uploads/...` object loads via
  `https://<staging-ref>.supabase.co/storage/v1/object/public/...` with no auth.
- **Owner-write:** signed-in user uploads an avatar in `/settings` → lands at
  `uploads/{their-uid}/<uuid>.<ext>`; a write to `uploads/<someone-else>/x.png`
  is rejected by RLS.
- **`media` bucket:** a client `INSERT` into `media` is rejected (no policy);
  only `migrate-storage.mjs` (service role) writes there.
- **Verification private:** anon `GET`
  `/storage/v1/object/public/verification/<uid>/<file>` → **400**; anon REST
  `verification_documents` → `[]`; the owner sees their doc row; a signed URL
  from `viewVerificationDoc` (admin) resolves for ~300 s then 400s.
- **Admin access:** an admin can read any `verification` object (policy
  `… OR public.is_admin()`) and mint a signed URL.

---

## 11. Do NOT implement pending audit fixes here (Part K)

These stay pending. None is a staging blocker (staging can run with each as-is):

- `event.status` → `isLiveNow()` parity fix — LIVE badge on Discover/Events will
  be dormant on staging; note it during verification, don't fix it.
- Base44 SDK analytics removal — the vite plugin's tracker is already off
  (`vite.config.js analyticsTracker: false`); the SDK's own analytics beacon may
  still 404 against the Vercel origin. Note it; don't fix it.
- Base44 MCP decision / `/oauth/consent` removal.
- `check_ins` lat/lng privacy (`0020`).
- Legacy media migration.
- Production migration gate / production data migration / provider cutover.

If verification uncovers that one of these genuinely **blocks** a staging flow,
stop and report it as a blocker rather than fixing it inline.

---

## 12. Staging deployment checklist (Part L)

### Infrastructure
- [ ] Supabase **staging** project created (not production)
- [ ] `supabase link --project-ref <staging-ref>` done
- [ ] `supabase db push` → migrations `0001–0019` applied (`migration list` clean)
- [ ] `seed.sql` catalog loaded (3 plans, 3 promotion products)
- [ ] RLS verified — every public table RLS-on, 0 policy-less tables, 10
      `USING(true)` all SELECT, 0 `WITH CHECK(true)` (§3.8)
- [ ] Storage buckets verified — `uploads`/`media`/`verification` with the right
      `public` flags + 8 `storage.objects` policies (§10.1)
- [ ] All 9 Edge Functions deployed; each returns 401 to an anon POST (§9)
- [ ] Functions / triggers verified — 6 pinned SECURITY DEFINER helpers, ~36
      triggers (§3.10)
- [ ] Auth configured — Site URL + `…/**` redirect URLs = the Vercel staging
      domain; email provider on; confirmations on (§3.5)
- [ ] Google OAuth configured — staging-specific Google client, redirect URI
      `https://<staging-ref>.supabase.co/auth/v1/callback`, enabled in Supabase (§7.2)
- [ ] SMTP configured on the staging project; one recovery + one confirmation
      email delivered (§8)

### Application
- [ ] Vercel **staging** project created, connected to the repo (or CLI deploy)
- [ ] `vercel.json` picked up — framework Vite, build `npm run build`, output
      `dist`
- [ ] Node.js version 22.x set in Vercel project settings
- [ ] SPA routing works — deep-link refresh renders, assets 200
- [ ] Env vars set in Vercel — `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
      the required `VITE_BACKEND_*` flags, `VITE_BASE44_APP_ID` blank
- [ ] All 18 `VITE_BACKEND_*` flags documented in `.env.example` ✅ (this commit)
- [ ] `DEFAULT_PROVIDER` still `'base44'` in code ✅ (unchanged)
- [ ] No production credentials in any committed file ✅ / no secret in Vercel
      client env
- [ ] Deployed bundle grep — no `service_role` / DB URL (§4.5)

### Verification test matrix

Run through the deployed staging app (all `VITE_BACKEND_*` flags = supabase):

| # | Flow | Pass when |
|---|---|---|
| 1 | Signup | email → (confirm) → `/onboarding` → Home |
| 2 | Login | email+password → authenticated app |
| 3 | Password recovery | recovery email → `/reset-password` → new password → app |
| 4 | Google OAuth | consent → back signed-in, no password prompt |
| 5 | Home / Tonight | all 7 rails render from Supabase; ranking sane; empty states OK |
| 6 | Discover | venues/events/artists tabs render; filters work |
| 7 | Events | `/events` grid; `/event/:id`; drafts hidden |
| 8 | Venues | `/venues` list + map; `/venue/:id` tabs |
| 9 | Artists | `/artist/:id`; DJ/promoter/staff dashboards |
| 10 | Posts | `/activity` feed; create a post (+ media) |
| 11 | Comments | add a comment; renders with author name |
| 12 | Likes | like / unlike (idempotent); count shows |
| 13 | Follows | follow / unfollow a venue + an artist |
| 14 | Check-ins | check in → +10 coins; replay → +0; other venue → +10 |
| 15 | Rewards | `/profile` Coins tab; `coin_balance == sum(ledger.delta)` |
| 16 | Business registration | `BusinessRegister` → application created |
| 17 | Venue/business management | `/business` dashboard; edit venue; create event; add DJ |
| 18 | Verification | upload a doc; admin groups it under the right application |
| 19 | Bookings | `BizBookings` add + confirm; second owner sees `[]` |
| 20 | Subscriptions | `BizSubscription` choose Pro (`requested`) → switch Premium |
| 21 | Promotions / Campaigns | create a campaign (status clamped `draft`); admin → `active` |
| 22 | Profile | `/profile` renders; `/settings` self-edit via Edge Function |
| 23 | Admin | `/admin` — users, featured, plans, campaigns, verifications |
| 24 | Role-protected routes | `/business` / `/admin` / `/artist/dashboard` gate correctly |
| 25 | Storage upload/download | avatar/flyer upload → `uploads/{uid}/…`; renders |
| 26 | Signed verification URLs | admin → 300 s signed URL resolves; anon → 400 |

### Also verify
- [ ] Browser console — **no new errors** on any of the above
- [ ] Network — no unexpected Base44 API calls (only the SDK analytics beacon,
      if P5 not yet done — note it)
- [ ] No `media.base44.com` requests for content created on staging (legacy
      media only, until Batch 2's `migrate-storage.mjs`)
- [ ] No authentication loops / `403 auth_required` bounce
- [ ] No RLS errors (`42501` / "row-level security") in any response
- [ ] No CORS errors (Supabase project's allowed origins include the Vercel domain)
- [ ] No broken deep links (every route survives a hard refresh)
- [ ] Mobile layout intact (375px width — the app is mobile-first)

---

## 13. What still requires manual setup (summary)

Everything in §3–§8 is manual and needs the operator's own accounts /
credentials. In order:

1. **Supabase:** create `vibes-staging`, `login`, `link`, `db push`
   (`0001–0019`), load `seed.sql`, deploy 9 functions, verify RLS / storage /
   triggers (§3).
2. **SMTP:** pick a provider, verify the domain, configure on the staging
   project (§8).
3. **Vercel:** create the staging project, set framework/Node/env vars, deploy,
   verify SPA routing + build (§4).
4. **Auth URLs:** set Site URL + redirect URLs on the staging Supabase project to
   the Vercel domain (§3.5 / §7.1).
5. **Google OAuth:** staging Google client + Supabase provider config (§7.2).
6. **GitHub (optional, later):** create a private repo, push, connect Vercel
   (§5).
7. **Load staging data** — with `BASE44_APP_ID` + `BASE44_ADMIN_TOKEN` (read-only
   admin session), run each exporter then its migrate step in dependency order
   (§13.1). `MIGRATION_TARGET=staging` only.
8. **Run the 26-point verification matrix** (§12); log every result.

The repository side (`vercel.json`, `.env.example`, all 12 exporters, this doc,
CI) is done — nothing else needs to be committed to make staging reproducible.

### 13.1 Staging data migration order

Per [`docs/CUTOVER-RUNBOOK.md`](CUTOVER-RUNBOOK.md) §2. Each domain: `export-*`
(Base44 → JSON), then `migrate-*.mjs --file` (dry-run, resolve every flagged
skip, then `--apply`), then the reconcile is printed inline. Every command runs
with `MIGRATION_TARGET=staging` (or `local`); `production` is refused by both the
exporter and `lib/config.mjs`.

```bash
export MIGRATION_TARGET=staging
export SUPABASE_URL=https://<staging-ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=<staging service role key>   # server-only
export BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token>

# 1. users + profiles
node scripts/migration/export-users.mjs        --out staging-users.json
node scripts/migration/migrate-users.mjs       --file staging-users.json --apply
node scripts/migration/migrate-profiles.mjs    --file staging-users.json --apply
# 2. storage — after Steps 3–7 write the media path columns (re-run then)
# 3. venues + businesses
node scripts/migration/export-venues.mjs                 --out staging-venues.json
node scripts/migration/export-business-applications.mjs  --out staging-business-applications.json
node scripts/migration/migrate-venues.mjs               --file staging-venues.json --apply
node scripts/migration/migrate-business-applications.mjs --file staging-business-applications.json --apply
# 4. events        5. artists        6. social + content        7. checkins + rewards
node scripts/migration/export-events.mjs      --out staging-events.json
node scripts/migration/migrate-events.mjs     --file staging-events.json --apply
node scripts/migration/export-artists.mjs     --out staging-artists.json
node scripts/migration/migrate-artists.mjs    --file staging-artists.json --apply
node scripts/migration/export-social.mjs      --out staging-social.json
node scripts/migration/migrate-social.mjs     --file staging-social.json --apply
node scripts/migration/export-content.mjs     --out staging-content.json
node scripts/migration/migrate-content.mjs    --file staging-content.json --apply
node scripts/migration/export-engagement.mjs  --out staging-engagement.json
node scripts/migration/migrate-engagement.mjs --file staging-engagement.json --apply
# 8. media re-home + verification/bookings/subscriptions/promotions (see CUTOVER-RUNBOOK Batch 2 / 8)
node scripts/migration/migrate-storage.mjs --apply
```

For each exporter record: source count, exported count, and from the migrate
step — inserted / updated / skipped / unresolved-FK counts, errors, and the
reconcile PASS/FAIL. All export output (`staging-*.json` / `production-*.json`
at the repo root, and `scripts/migration/*.json`) is git-ignored.

---

## 14. Blockers / notes

- **~~6 missing exporters~~ — RESOLVED (Step 22).** All 12 exporters now exist;
  a data-complete staging load is possible (§13.1). Running the exporters needs
  a Base44 admin session token (`BASE44_ADMIN_TOKEN`) — a manual/operator input.
- **No production Supabase project / no `MIGRATION_TARGET=production`** — correct
  and intentional; unchanged by this step.
- **`config.toml` vs hosted project** — the file is local-stack config. All
  hosted-staging auth/OAuth/SMTP/URL settings are dashboard operations so the
  file is never pushed in a way that disables Google or resets URLs.
- **Node on Vercel** — set 22.x in project settings (Vercel ignores `.nvmrc`).
