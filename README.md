# VIBES

Real-time nightlife discovery, social, and commerce platform. The primary
question it answers: **what is happening tonight?**

- **Frontend:** React 18 + Vite 6 SPA · React Router 6 · Tailwind + shadcn/ui · TanStack Query
- **Backend (target):** Supabase — Auth · Postgres · Row-Level Security · Edge Functions · Storage
- **Backend (current, being retired):** Base44 platform — kept only as a per-domain fallback during migration
- **Source of truth:** this private GitHub repository

The app is mid-migration from Base44 to Supabase, one domain at a time, behind a
provider seam (`src/services/*`). Every domain now has a Supabase provider (the
last, `tonight`, landed in Step 19), but Base44 stays the default backend until
each domain is verified on Supabase and explicitly cut over. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full picture: the service
seam, the Supabase schema, the security model, the Base44 exit plan, the testing
requirements, and the production-cutover rules.

## Quick start

```bash
npm ci
cp .env.example .env.local   # fill in only what you need; never commit it
npm run dev                  # Vite dev server
```

Running any Supabase-backed suite or a `VITE_BACKEND_<domain>=supabase` build
needs the local stack:

```bash
npx supabase start           # Postgres + Auth + Storage + Edge Runtime (Docker)
npx supabase db reset        # re-apply migrations 0001..NNNN + seed
```

## Quality gate

CI (`.github/workflows/ci.yml`) runs all of this on Linux for every push and PR.
Run it locally before finishing a change:

| Command | Needs local Supabase stack |
| --- | --- |
| `npm run lint` | no |
| `npm run typecheck:services` | no |
| `npm test` | no |
| `npm run test:rls` | no (in-process Postgres) |
| `npm run build` | no |
| `npm run test:auth` | yes |
| `npm run test:profiles` | yes |
| `npm run test:venues` | yes |
| `npm run test:events` | yes |
| `npm run test:artists` | yes |
| `npm run test:social` | yes |
| `npm run test:content` | yes |
| `npm run test:checkins` | yes (Edge Runtime) |
| `npm run test:rewards` | yes |
| `npm run test:storage` | yes (storage service) |
| `npm run test:businesses` | yes (Edge Runtime) |
| `npm run test:verification` | yes (Edge Runtime) |
| `npm run test:bookings` | yes |
| `npm run test:subscriptions` | yes |
| `npm run test:promotions` | yes |
| `npm run test:tonight` | yes (Edge Runtime) |
| `npm run test:functions` | yes (Edge Runtime) |
| `npm run test:migration` | yes |
| `npx supabase db lint` | yes |

The stack-backed suites auto-skip their integration blocks when the stack is not
running, so they are safe to run on a laptop without Docker — but CI runs them
for real. Do not weaken a test to get a green result.

## Repository layout

```
src/pages/          route screens
src/components/      feature components; components/ui/ = shadcn primitives (do not restyle)
src/lib/            shared logic — tonight.js (event lifecycle + ranking), roles.js, nightlife.js
src/services/       the provider seam — one folder per domain, {types,base44,supabase,index}.ts
src/api/            Base44 client (retired at the end of the migration)
supabase/migrations/  0001..NNNN — the target schema, deterministic order
supabase/functions/   Deno Edge Functions (privileged writes)
scripts/migration/    Base44 -> Supabase data migration + reconciliation tooling
entities/           Base44 entity schemas (reference only; retired with Base44)
functions/          Base44 Deno functions (reference only; replaced by supabase/functions/)
docs/               architecture, migration strategy, security model, exit plan
```

## Security

- **RLS is the security boundary.** Client-side role checks are UX only.
- No service-role key, database URL, or JWT secret ever reaches the browser
  bundle. Server-only credentials live in Edge Functions or migration tooling.
- `.env*` files are git-ignored (`.env.example` excepted). Never commit real
  secrets, Supabase service-role credentials, or Base44 tokens.

Full model in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
