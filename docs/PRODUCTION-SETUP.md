# VIBES — Production Infrastructure Setup

> **Status: PLAN ONLY. Nothing here has been executed.** No production Supabase
> project exists, no GitHub remote exists, no hosting is configured, and the
> production migration path is intentionally blocked.
> Current HEAD when written: `8c6f8fa`. Migrations: `0001–0019`.
> Companion: [`docs/CUTOVER-RUNBOOK.md`](CUTOVER-RUNBOOK.md) (the batch-by-batch
> cutover that runs *after* everything here is done),
> [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), [`.env.example`](../.env.example).

This document is the checklist a developer follows to stand up everything the
independent, Supabase-backed VIBES app needs **before** the first cutover batch.
It describes the target state and the exact future sequence; it does not create
or configure anything.

Where a command exists in the repo it is shown. Where it does not, the text
reads **`COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION`** rather
than a guess.

---

## Overview

| Layer | Today | Target |
|---|---|---|
| Hosting | Base44 platform hosting | **Vercel** (static SPA + edge rewrites) |
| Backend | Base44 BaaS | Supabase (Postgres + Auth + Storage + Edge Functions) |
| Auth | Base44 auth (token/URL) | Supabase Auth (GoTrue) — email/password + Google OAuth |
| Media | `media.base44.com` / Wix CDN | Supabase Storage (`uploads`, `media`, `verification` buckets) |
| CI | none (no remote) | GitHub Actions (`.github/workflows/ci.yml` — already written) |
| Deploy | Base44 | Vercel Git integration (build on push) |
| Data migration | staging-only tooling | guarded `MIGRATION_TARGET=production` path (**to be built**) |

**Environments:** `local` (developer stack) → `staging` (a real hosted Supabase
project + a Vercel deploy) → `production`. The migration tooling recognises
`local` and `staging` today; `production` is added by §D.

**Do staging first.** [`docs/STAGING-SETUP.md`](STAGING-SETUP.md) is the
repeatable procedure for the `staging` environment — the same steps as §A–§C
here, but against a **staging** Supabase project and Vercel deploy. Staging is
where every cutover batch and the production migration path are proven before
production exists. The repository additions staging needs (`vercel.json`, the
`.env.example` client/server split) are already committed.

**Dependency between this doc and the runbook:** every item in §A–§D must be
`DONE` before `CUTOVER-RUNBOOK.md` Batch 1. §D specifically must be built and
tested on staging before any production `migrate` command is possible.

---

## A. Vercel / static SPA hosting

### A.1 Build settings

| Setting | Value | Source |
|---|---|---|
| Framework preset | Vite | — |
| Install command | `npm ci` | — |
| Build command | `npm run build` | `package.json` → `vite build` |
| Output directory | `dist` | Vite default; also `base44/config.jsonc` `outputDirectory` |
| Node version | `22` | `.nvmrc` |

### A.2 SPA rewrite (required)

React Router uses history routing. Every path must serve `index.html` or a deep
link / refresh 404s. On Vercel this is a `vercel.json` at the repo root:

```jsonc
// vercel.json  — TO BE CREATED during implementation, not in Step 20
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

(Do not add `vercel.json` in Step 20 — it is listed here as the required
artifact for the implementation step.)

### A.3 Environment variables

Vite exposes **only** `VITE_`-prefixed vars to the browser bundle. Anything
secret must never be `VITE_`.

**Client-safe (set in Vercel for the relevant environment):**

| Var | Preview / Staging | Production | Notes |
|---|---|---|---|
| `VITE_SUPABASE_URL` | `https://<staging-ref>.supabase.co` | `https://<prod-ref>.supabase.co` | the anon-key project URL |
| `VITE_SUPABASE_ANON_KEY` | staging anon key | production anon key | designed public; RLS is the gate |
| `VITE_BACKEND_<domain>` | `supabase` for domains under test | **unset until that batch** (see runbook) | build-time; `DEFAULT_PROVIDER` stays `base44` |
| `VITE_BASE44_APP_ID` | unset (or a throwaway) | **unset** | leaving it unset avoids Base44 analytics traffic; task **P5** strips the SDK init entirely |
| `VITE_BASE44_FUNCTIONS_VERSION` | unset | unset | Base44-only |
| `VITE_BASE44_APP_BASE_URL` | unset | unset | Base44-only |

**Never set as `VITE_`** (these belong only in a server shell / the migration
runner / Supabase's own function env): `SUPABASE_SERVICE_ROLE_KEY`,
`SUPABASE_DB_URL`, `DATABASE_URL`, `JWT_SECRET`, `BASE44_ADMIN_TOKEN`,
`SUPABASE_AUTH_GOOGLE_SECRET`, any payment / SMTP secret. `scripts/migration/lib/config.mjs`
actively refuses to run if it sees a server-secret-looking name under a `VITE_`
prefix — keep it that way.

### A.4 Environments

- **Preview / Staging** — a Vercel project connected to the repo, pointing at the
  **staging** Supabase project. Used to exercise every cutover batch before
  production. This is where `CUTOVER-RUNBOOK.md`'s "STAGING (proven)" commands run.
- **Production** — the same Vercel project's production branch (or a second
  project), pointing at the **production** Supabase project. Flags flipped one
  batch at a time per the runbook.

### A.5 Do NOT (Step 20)

Do not create the Vercel project, do not connect the repo, do not set any
variable, do not deploy.

---

## B. Production Supabase project

Exact future sequence. **Do not execute any of this in Step 20.**

### B.1 Create the project
1. Create a new Supabase project (region close to the primary user base —
   Africa/Johannesburg users → `eu-central-1` or the nearest available).
2. Record the project ref, `Project URL`, `anon` key, and `service_role` key.
   Put the service-role key in a secure secret store — never in the repo, never
   a `VITE_` var.
3. Set `SUPABASE_PROJECT_REF_PROD=<ref>` in the operator's shell / secret store
   (mirrors `.env.example`).

### B.2 Link + push migrations
```bash
# STAGING (proven form):
supabase link --project-ref <staging-ref>
supabase db push            # applies supabase/migrations/0001 … 0019 in order
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
#   supabase link --project-ref <prod-ref>  &&  supabase db push
```
- Verify: `supabase migration list` shows `0001 … 0019` all applied.
- Before Batch 7: also push **`0020`** (the `check_ins` lat/lng public-read
  restriction — runbook task P7; separately authored + approved).

### B.3 Deploy Edge Functions (all 9)
```bash
# STAGING (proven form — per scripts/migration/README.md):
supabase functions deploy updateMyProfile deactivateMyAccount createVenue \
  respondEventArtist respondStaffAssociation awardCheckInCoins viewVerificationDoc \
  createBusinessApplication submitVerificationDocument
# PRODUCTION:
COMMAND TO BE DEFINED DURING PRODUCTION-SETUP IMPLEMENTATION
```
- All 9 have `verify_jwt = false` in `supabase/config.toml` (each verifies its
  own bearer token and owns its 401). `supabase config push` propagates that.
- The platform injects `SUPABASE_SERVICE_ROLE_KEY` into each function's env — no
  manual secret needed for the functions themselves.
- Verify each: an anonymous `POST` returns `401` with a clean JSON body.

### B.4 Storage buckets (3)
The `0018` migration `INSERT`s the bucket rows, so `db push` (B.2) creates them:

| Bucket | `public` | Size limit | MIME allow-list | Write policy |
|---|---|---|---|---|
| `uploads` | `true` | 25 MB | images + mp4/webm/quicktime | owner only (`foldername[1] = auth.uid()`) + `storage_path_is_safe` |
| `media` | `true` | 50 MB | images + video | **none** — service-role / `migrate-storage.mjs` only |
| `verification` | `false` | 25 MB | png/jpeg/webp/pdf | owner insert only; owner-or-admin read; no update |

- Verify: `select id, public from storage.buckets` returns exactly these three.
- Verify the `storage.objects` policies from `0018` exist: `uploads_public_read`,
  `uploads_owner_insert/update/delete`, `media_public_read`,
  `verification_owner_or_admin_read`, `verification_owner_insert`,
  `verification_owner_or_admin_delete`.

### B.5 Auth configuration
Set on the production project (Dashboard → Authentication, or `config.toml` +
`supabase config push`):

| Setting | Value | Notes |
|---|---|---|
| `site_url` | `https://<production-domain>` | currently `http://127.0.0.1:3000` (local only) |
| `additional_redirect_urls` | production domain + `…/set-new-password` + `…/oauth/consent` (and the staging equivalents on the staging project) | currently localhost:5173 variants |
| `enable_signup` | `true` | keep |
| `minimum_password_length` | `8` recommended (currently `6`) | decision — see §Decisions |
| `enable_confirmations` (email) | **`true` for new signups** | decision #12 — currently `false`; must be tested with the recovery/login flow first |
| `enable_refresh_token_rotation` | `true` | keep |
| JWT expiry | `3600` | keep |

### B.6 Google OAuth
Currently `[auth.external.google] enabled = false`. Before Batch 1:
1. In Google Cloud Console, create an **OAuth 2.0 Web client** for the production
   Supabase project.
2. Authorized redirect URI: `https://<prod-ref>.supabase.co/auth/v1/callback`.
3. Set (server-side, never `VITE_`):
   - `SUPABASE_AUTH_GOOGLE_CLIENT_ID`
   - `SUPABASE_AUTH_GOOGLE_SECRET`
4. In `config.toml`, `[auth.external.google] enabled = true` (keep
   `skip_nonce_check = true` for the sign-in-with-Google flow) → `supabase config push`.
5. Verify a full Google round-trip on staging first, then production.

### B.7 SMTP (auth email)
`[auth.email.smtp]` is commented out (local uses the built-in local SMTP). For
production, password recovery + email confirmation need a real sender:
1. Choose a provider (SendGrid / Postmark / SES / Resend).
2. Set `[auth.email.smtp]` `host` / `port` / `user` / `pass` (`pass` via
   `env(<PROVIDER_API_KEY>)`), `admin_email`, `sender_name`.
3. `supabase config push`.
4. Verify: trigger one recovery email and one confirmation email; both arrive,
   links resolve to the production domain.
5. Note `[auth.rate_limit] email_sent = 2` per hour — raise it for the cutover
   week if sending recovery links in bulk, then restore.

### B.8 Email-confirmation behaviour decision
- **Migrated users:** `migrate-users.mjs` sets `email_confirm` per the export
  (or "all confirmed" if the Base44 export lacks the field — documented
  acceptance). They authenticate via the one-time recovery link, not a
  confirmation email.
- **New signups:** recommended `enable_confirmations = true` so a new email is
  verified before first sign-in.
- **Must test before Batch 1:** a migrated user's recovery→login path and a brand
  new signup's confirm→login path, on staging, with real SMTP.

### B.9 Verify RLS + health
```bash
# proven locally; run against the linked project:
supabase db lint --linked --fail-on error     # or --local for the dev stack
```
- `select relname, relrowsecurity from pg_class join pg_namespace n on n.oid=relnamespace
  where n.nspname='public' and relkind='r'` → **every** row `relrowsecurity = t`.
- No `public` table without at least one policy.
- Spot-check: `USING (true)` appears only on `SELECT` policies for the public
  discovery tables (`venues`, `artists`, `event_artists`, `follows`, `likes`,
  `check_ins`, `promoter_profiles`, `staff_profiles`, `promotion_products`,
  `subscription_plans`); **no `WITH CHECK (true)` anywhere.**
- The 6 `SECURITY DEFINER` helpers (`is_admin`, `is_moderator`, `owns_venue`,
  `owns_verification_subject`, `business_member_of`, `handle_new_user`) each have
  `search_path` pinned.
- Run the full CI gate against a stack seeded from these migrations
  (`.github/workflows/ci.yml` — see §C) — it must be green.

### B.10 Seed
`supabase/seed.sql` runs on `db reset` locally. For a production project, decide
whether the catalog seeds (`subscription_plans` free/pro/premium,
`promotion_products` boost_event/feature_venue/city_takeover) are:
- applied via `seed.sql` on first `db push`, **or**
- created by the Batch 8 migration's upsert-by-`code` (it preserves ids either
  way).
Recommended: let `seed.sql` create them, then Batch 8 reconciles.

### B.11 Do NOT (Step 20)
Do not create the project, link, push, deploy functions, configure auth/OAuth/SMTP,
or run any health check against a production project.

---

## C. GitHub / CI/CD

### C.1 Current state
- `.github/workflows/ci.yml` exists and is complete: two parallel Linux jobs —
  `checks` (lint, `typecheck:services`, `npm test`, `test:rls`, `build`) and
  `supabase` (boots the real stack, `db lint`, all 18 domain suites,
  `test:functions`, `test:migration`). No repository secrets required (uses the
  public Supabase demo keys).
- **There is no git remote.** CI has never run.

### C.2 Future sequence
1. Create a **private** GitHub repository.
2. `git remote add origin <url>` → `git push -u origin master`.
   - Pre-push secret scan (already run historically, re-run):
     `git log -p | grep -nE "service_role|SERVICE_ROLE_KEY|JWT_SECRET|BASE44_ADMIN_TOKEN"`
     → only the public supabase-demo anon JWT should appear.
3. Confirm the `CI` workflow runs on the push and both jobs pass.
4. Branch protection on `master`: require the `CI` check.

### C.3 Deployment job (to be added)
CI currently **builds but does not deploy**. Add either:
- **Vercel Git integration** (simplest): Vercel builds + deploys on every push to
  `master` (production) and every PR (preview). No workflow change needed.
- **or** a `deploy` job in `ci.yml` that runs after `checks` + `supabase` pass
  and calls the Vercel deploy hook / CLI. Requires a `VERCEL_TOKEN` /
  `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` repository secret.

Recommended: Vercel Git integration, gated on the GitHub `CI` check passing.

### C.4 Required secrets
| Secret | Where | For |
|---|---|---|
| (none) | GitHub Actions | the CI gate needs no secrets |
| `VERCEL_TOKEN` etc. | GitHub Actions **or** Vercel dashboard | deploy (only if using a CI deploy job) |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | operator shell / a protected "release" workflow | future `supabase db push` / `functions deploy` from CI (optional — can stay manual) |

### C.5 Build + deploy verification
- [ ] `CI` green on `master`.
- [ ] A preview deploy renders the login page.
- [ ] A production deploy renders the login page and `activeBackends()` shows the
      expected provider set for the current batch.

### C.6 Do NOT (Step 20)
Do not create the remote, push, or configure any deploy integration.

---

## D. Production migration tooling

**The current tooling cannot migrate production, by design.**
`scripts/migration/lib/config.mjs` → `loadConfig()`:

```js
const SAFE_TARGETS = new Set(['local', 'staging']);
// ...
if (!SAFE_TARGETS.has(target)) errors.push('MIGRATION_TARGET must be one of local | staging ...');
```

Every `migrate-*.mjs` and `export-*.mjs` calls `loadConfig()`, so a
`MIGRATION_TARGET=production` run throws today. This section **designs** the safe
production path. **Do not implement it in Step 20.**

### D.1 Design goals
1. Production is never reachable by accident — not from `.env.local`, not from a
   stray `VITE_` var, not from a typo, not from staging config left in the shell.
2. Every production run is: **dry-run first → explicit human confirmation →
   backup confirmed → apply → reconcile → row-count/checksum proof → recorded**.
3. The path is auditable — each run writes a manifest.

### D.2 Activation gates (ALL required, in `loadConfig()` + a new preflight)

| # | Gate | Rule |
|---|---|---|
| 1 | `MIGRATION_TARGET=production` | add `'production'` to `SAFE_TARGETS` **only** behind gate 2 |
| 2 | `MIGRATION_ALLOW_PRODUCTION=I_UNDERSTAND` (exact literal) | a second, deliberately awkward env var; absence → hard refuse even with `MIGRATION_TARGET=production` |
| 3 | `--production` CLI flag | must be passed explicitly on the command; absence → refuse |
| 4 | URL sanity | `SUPABASE_URL` must match `^https://<expected-prod-ref>\.supabase\.co$` where `<expected-prod-ref>` comes from a separate `SUPABASE_PROJECT_REF_PROD` var — a staging URL with production flags → refuse |
| 5 | No `VITE_` leakage | keep the existing check; additionally refuse if **any** `VITE_BACKEND_*` var is set in the runner's env (the migration runner must not be a build environment) |
| 6 | `--dry-run` must have run | the tool writes a dry-run manifest (gate 8); `--apply --production` refuses unless a matching, recent dry-run manifest for the same input file + target exists |
| 7 | Interactive confirmation | on `--apply --production`, print the target URL + row counts + the manifest hash and require the operator to type a challenge phrase (skip only with `--yes-i-have-a-backup`, which is itself logged) |
| 8 | Backup confirmation | refuse `--apply --production` unless `MIGRATION_BACKUP_CONFIRMED=<timestamp within 24h>` is set (the operator sets it after taking + verifying a PITR snapshot / `pg_dump`) |

Any gate failing → exit non-zero, write nothing, print exactly which gate failed.

### D.3 Run sequence (per domain / batch)

1. **`export --production`** → `production-<domain>.json` (gates 1–5).
   All 12 exporters now exist — `export-venues.mjs` / `export-events.mjs` /
   `export-artists.mjs` / `export-social.mjs` / `export-content.mjs` /
   `export-engagement.mjs` landed in Step 22 (with `lib/export-base44.mjs` +
   `__tests__/exporters.test.mjs`). The production path (P1) adds the
   `--production` flag + gates to them; the staging form (`--out`, `--dry-run`,
   Base44 creds only, refuses `MIGRATION_TARGET=production`) is unchanged.
2. **Source export verification** — the export step prints a summary (row counts,
   id format check, unresolved-FK preview) and writes an **export manifest**
   (`production-<domain>.manifest.json`: source counts, sha256 of the file,
   timestamp, Base44 app id).
3. **Destination connectivity check** — `preflight --production`: `SELECT 1`,
   confirm migrations `0001–0019` (and `0020` for engagement) applied, confirm
   the Edge Functions this domain needs return `401` for anon, confirm bucket
   presence for media-bearing domains.
4. **`--dry-run --production`** — reports Base44 count, expected Supabase count,
   skips, unresolved FKs, id remaps; **writes nothing**; writes a **dry-run
   manifest** (gate 6). Operator resolves every flagged item.
5. **Backup / snapshot** — take a Supabase PITR snapshot (or `pg_dump` of the
   affected tables) + `auth.users` export. Verify it restores on a scratch
   project for Batch 1. Set `MIGRATION_BACKUP_CONFIRMED` (gate 8).
6. **`--apply --production`** — gates 1–8; interactive challenge (gate 7);
   applies; prints per-action tallies; writes an **apply manifest** (what was
   inserted/updated/skipped, with ids).
7. **Reconciliation** — the `--apply` step runs the domain's reconcile inline
   (must be all `PASS` or exit 1); also run the standalone
   `reconcile-<domain>.mjs --production` for a second, independent pass.
8. **Row-count / checksum proof** — a `verify --production` step compares:
   `count(*)` per table vs. the export manifest; a sha256 over
   `(id, updated_at)` sorted, vs. an expected value where computable; for
   engagement, `coin_balance == sum(reward_ledger.delta)` for every migrated
   user (HARD).
9. **Final cutover approval** — a human signs off on the manifests + the verify
   output. Only then does `CUTOVER-RUNBOOK.md` proceed to the flag flip for that
   batch.

### D.4 What must NEVER activate production
- `.env.local` — the runner ignores `.env.local`; only `process.env` +
  `--env-file` (and `--env-file` must not be `.env.local`).
- A missing `MIGRATION_TARGET` → refuse (already true).
- `MIGRATION_TARGET=staging` with a production URL → gate 4 refuses.
- An arbitrary `VITE_*` var → gate 5 refuses.
- CI → the migration scripts are never invoked by `ci.yml` and must not be; a
  future release workflow that does must set every gate explicitly and require a
  manual `workflow_dispatch` approval.

### D.5 Do NOT (Step 20)
Do not implement any of §D. This is a specification for a later, separately
reviewed change.

---

## E. Google OAuth setup (summary — detail in §B.6)

1. Google Cloud project → OAuth consent screen (External; app name, support
   email, logo, domain).
2. OAuth 2.0 Web client → redirect URI
   `https://<prod-ref>.supabase.co/auth/v1/callback`.
3. `SUPABASE_AUTH_GOOGLE_CLIENT_ID` + `SUPABASE_AUTH_GOOGLE_SECRET` (server-side).
4. `[auth.external.google] enabled = true`, `skip_nonce_check = true` →
   `supabase config push`.
5. `additional_redirect_urls` includes the production app origin + `/` +
   `/set-new-password`.
6. Verify a full round-trip on staging, then production, **before Batch 1**.
7. Google-OAuth users are **unaffected by the password reset** — confirm the
   comms (runbook P9) say so.

---

## F. SMTP / auth email setup (summary — detail in §B.7)

1. Pick a provider; verify the sending domain (SPF/DKIM).
2. `[auth.email.smtp]` host/port/user/pass/admin_email/sender_name →
   `supabase config push`.
3. Customise templates if desired (`supabase/templates/…` referenced in
   `config.toml`, currently commented out).
4. Raise `[auth.rate_limit] email_sent` for the cutover week (recovery-link
   blast), then restore to `2`.
5. Test: recovery email + confirmation email both arrive and resolve to the
   production domain.

---

## G. Production data migration (summary — full design in §D)

- Order = `CUTOVER-RUNBOOK.md` batch order (auth/profiles → storage → … → tonight).
- Each domain: `export --production` → verify → `preflight` → `--dry-run` →
  backup → `--apply` → reconcile → `verify` (counts/checksums) → sign-off →
  flag flip.
- IDs are preserved (Base44 UUID → Supabase PK) so every migration is idempotent
  and a clean re-run after a fix is safe.
- `tonight` has no data and no migration.
- `storage` and (later) `verification` also move file **objects**, not just
  rows — budget time + Storage quota for the byte transfer.

---

## H. Production migration safety gates (the short version of §D)

A production migration run refuses unless **all** of:
1. `MIGRATION_TARGET=production`
2. `MIGRATION_ALLOW_PRODUCTION=I_UNDERSTAND`
3. `--production` flag on the command
4. `SUPABASE_URL` matches the configured production ref
5. no `VITE_*` (esp. `VITE_BACKEND_*`) vars in the runner env
6. a recent matching `--dry-run` manifest exists
7. interactive challenge phrase typed
8. `MIGRATION_BACKUP_CONFIRMED` set to a timestamp within 24 h

…and it always: dry-runs, writes a manifest, reconciles inline, and emits a
row-count/checksum proof.

---

## I. Post-setup verification (before Batch 1)

- [ ] Vercel preview + production projects exist, build green, SPA rewrite works,
      env vars set (flags all unset).
- [ ] Production Supabase project: `0001–0019` applied, 9 functions deployed
      (anon → 401), 3 buckets present with the right policies, RLS on every
      table, `db lint` clean.
- [ ] Google OAuth round-trip works on staging **and** production.
- [ ] SMTP: recovery + confirmation emails arrive and resolve to the prod domain.
- [ ] GitHub remote exists; `CI` green on `master`; branch protection on.
- [ ] Deploy integration works (push → build → deploy).
- [ ] `MIGRATION_TARGET=production` path built (§D), all 8 gates tested to refuse
      correctly, and a full staging dry-run/apply/reconcile/verify pass for at
      least one domain.
- [x] All 6 staging exporters (`venues`, `events`, `artists`, `social`,
      `content`, `engagement`) written + tested — Step 22.
- [ ] Runbook tasks P3–P8 merged (or explicitly deferred with sign-off).
- [ ] Auth comms (P9) finalised; cutover week scheduled.
- [ ] A full PITR / backup + restore drill completed on a scratch project.

Only when every box is ticked does [`docs/CUTOVER-RUNBOOK.md`](CUTOVER-RUNBOOK.md)
Batch 1 begin.

---

## J. Decisions (resolved) — authoritative list

The final audit surfaced 12 decisions. Each is recorded here with the current
situation, options, the recommended default, and the pre-cutover action.
Recommended defaults are adopted unless a later review overrides them.

### 1. Production host
- **Situation:** no host config in the repo; app was on Base44 hosting.
- **Options:** Vercel · Netlify · Cloudflare Pages · self-hosted static + CDN.
- **Recommendation:** **Vercel** (Vite preset, Git previews, simple SPA rewrite,
  edge network).
- **Before cutover:** §A — create the project, set env vars (flags unset), add
  `vercel.json` rewrite, connect the repo.

### 2. Production Supabase project
- **Situation:** none exists; migrations only applied locally.
- **Options:** create now vs. defer.
- **Recommendation:** **create it after Step 20 is approved** — everything else
  (function deploy, OAuth, SMTP, staging dry-runs) depends on it.
- **Before cutover:** §B in full; `db lint` clean; CI green against a stack from
  these migrations.

### 3. Production migration path
- **Situation:** `MIGRATION_TARGET` hard-gated to `local`/`staging`; no production
  path.
- **Options:** (a) guarded `MIGRATION_TARGET=production` in the tooling ·
  (b) a manual runbook only.
- **Recommendation:** **(a) — guarded `MIGRATION_TARGET=production`** with the 8
  gates in §D (explicit confirm var + `--production` flag + URL match + no-VITE
  + dry-run-first + interactive challenge + backup confirmation), plus a manifest
  and inline reconciliation.
- **Before cutover:** implement + test §D (separate reviewed change); prove one
  domain end-to-end on staging.

### 4. `event.status` / LIVE badge
- **Situation:** `EventCard.jsx`, `Events.jsx`, `Discover.jsx` read
  `event.status === 'live'`. Base44 `Event` has a stored `status` (default
  `scheduled`); Supabase `events` has no such column → `undefined` after Batch 4,
  so the LIVE badge never shows and Discover's "Open now" filter never matches.
- **Options:** (a) accept (the badge was likely dormant on Base44 too) ·
  (b) small follow-up switching those 3 spots to `isLiveNow(event)` from
  `src/lib/tonight.js` · (c) synthesize a `status` field in the provider.
- **Recommendation:** **(b)**. **Do NOT do (c)** — synthesizing a status column
  conflates the publication / lifecycle / verification axes the project
  deliberately keeps separate.
- **Before cutover:** merge the `isLiveNow()` fix (runbook task **P3**) before
  Batch 4, or record explicit acceptance of the cosmetic gap.

### 5. Legacy `Promotion` / Offers tab
- **Situation:** `promotions.listPromotions()` returns `[]` on Supabase (decision
  D1=D, Step 18). `VenueProfile.jsx` "Offers" tab → permanently empty after
  Batch 8. No code path anywhere creates a `Promotion`.
- **Options:** migrate to a new table · defer to Phase 2 · remove the Offers UI.
- **Recommendation:** **do not assume zero rows.** Run a production/source
  **row-count check** on the Base44 `Promotion` entity first.
  - 0 rows → remove the Offers tab as cleanup (separate small PR).
  - >0 rows → decide migrate-vs-accept-loss with the product owner.
- **Before cutover:** the count check + decision (runbook task **P4**). **Do not
  delete the UI in Step 20.**

### 6. Base44 MCP server
- **Situation:** `base44/mcp.json` + `/oauth/consent` route expose
  `respond_staff_association` + `view_verification_doc` to AI clients via Base44
  platform OAuth endpoints (`/api/apps/<appId>/mcp/*`). Those endpoints vanish
  off Base44 hosting.
- **Options:** drop it · rebuild on Supabase.
- **Recommendation:** **drop** the Base44-specific MCP route + `base44/` config
  if the VIBES product does not actively require it. Rebuilding an MCP server on
  Supabase is **explicitly separate future work**, out of scope for this
  migration.
- **Before cutover:** confirm non-use, then remove the route + config (runbook
  task **P8**). **Do not rebuild the MCP in Step 20.**

### 7. Base44 SDK analytics
- **Situation:** `src/api/base44Client.js` `createClient()` initialises the
  Base44 SDK on every page load; its analytics module POSTs to
  `/api/apps/<appId>/analytics/track/batch` (traffic to Base44 if `appId` set,
  404 noise if not).
- **Options:** leave `VITE_BASE44_APP_ID` unset (harmless 404s) · strip the SDK
  init from the production build.
- **Recommendation:** **strip / disable** the analytics initialisation so the
  independent deployment generates no Base44 analytics traffic and no 404 noise.
- **Before cutover:** implement (runbook task **P5**) before public launch. Not
  a functional blocker. **Do not implement in Step 20.**

### 8. `media.base44.com`
- **Situation:** legacy media columns hold Base44/Wix CDN URLs; the `<Image>`
  component still transforms them. `migrate-storage.mjs` re-homes them to the
  `media` bucket but has not been run to completion on any real data.
- **Options:** fully migrate all media to Supabase Storage · accept Base44 CDN as
  a permanent runtime dependency.
- **Recommendation:** **fully migrate.** Production cutover should not
  intentionally retain the Base44 CDN as a permanent dependency; any exception
  needs specific approval.
- **Before cutover:** run `migrate-storage.mjs --apply` (Batch 2, and again after
  Batch 6 for post media) until `reconcile-storage.mjs` reports 0 `unmigrated`
  (runbook task **P6**).

### 9. `check_ins` lat/lng exposure
- **Situation:** `check_ins_select USING (true)` — any authenticated user reads
  every check-in row including `lat` / `lng`. Supabase-origin check-ins have null
  coordinates (the Edge Function never writes them), but **migrated historical
  check-ins may carry a user's physical location**.
- **Options:** keep (matches Base44) · restrict the public read to exclude
  lat/lng · delete historical coordinates.
- **Recommendation:** **restrict** — replace the public read path with a
  **column-scoped view / query that excludes `lat`/`lng`** (a new migration
  `0020`). **Prefer a view over deleting historical data.**
- **Before cutover:** author + review `0020`; push it to production **before
  Batch 7** (runbook task **P7**). **Do not implement in Step 20.**

### 10. Auth communication
- **Situation:** migrated users have no usable password until they use a one-time
  recovery link; the app is entirely auth-gated.
- **Options:** email-only · email + in-app banner · staged rollout.
- **Recommendation:** **one-time "set your new password" email + an in-app
  banner** for the cutover week. Document auth as **operationally one-way**
  (rollback leaves in-window signups / password-resets stranded from Base44).
- **Before cutover:** finalise copy, pick the week, confirm Google-OAuth users
  are told they're unaffected (runbook task **P9**).

### 11. Cutover cadence
- **Situation:** 9 batches, per the dependency graph.
- **Options:** one batch/day · faster · slower.
- **Recommendation:** **one batch per day**, each with staging verification +
  production smoke tests + a soak period before the next. **Batch 7
  (checkins/rewards) runs inside a short write freeze** because the coin ledger
  is append-only and irreversible.
- **Before cutover:** schedule; assign an operator + a monitor per batch.

### 12. Email confirmations
- **Situation:** `enable_confirmations = false` (users sign in without confirming).
- **Options:** keep off · on for new signups.
- **Recommendation:** **enable confirmation for new signups**, while ensuring
  migrated users (handled via the recovery link, not a confirmation email) still
  work.
- **Before cutover:** with real SMTP on staging, test both a migrated user's
  recovery→login and a new signup's confirm→login **before Batch 1**.

---

## K. Open items not covered by the 12 decisions

- **`typecheck` (jsconfig, whole-app)** has ~11 pre-existing JSX prop-type errors
  in `VenueProfile.jsx` / `Venues.jsx` / `Verification.jsx`. **Not in the CI
  gate** (CI runs `typecheck:services` only). Not migration-related; optional
  cleanup, not a blocker.
- **`storage` / `verification` providers** use `export default {…}` +
  `import supabase from './supabase'` while the other 16 domains use
  `import * as supabase`. Cosmetic; both compile and run. Optional tidy-up.
- **No pagination anywhere** — admin lists hard-cap at `limit: 200` and filter
  client-side. Pre-existing (Base44 did the same); a scale limitation to track,
  not a cutover blocker.
- **1.2 MB single JS bundle**, no route code-splitting. Pre-existing perf item.
- **`_shared.ts` dead placeholder code** (`supabasePlaceholder`,
  `NotImplementedError`, `notImplemented`) — zero references; safe to remove.
  Handled as the optional cleanup in Step 20.
