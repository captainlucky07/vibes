# VIBES

Real-time nightlife discovery, social and commerce platform. The primary question
it answers: **what is happening tonight?**

## Stack

- **Frontend:** React 18 + Vite 6 SPA, React Router 6, Tailwind + shadcn/ui, TanStack Query
- **Backend (target):** Supabase — Auth, Postgres, RLS, Edge Functions, Storage
- **Backend (being migrated off):** Base44 platform — per-domain fallback only during migration
- **Source of truth:** private GitHub repo; CI in `.github/workflows/ci.yml`
- Entry: `index.html` → `src/main.jsx` → `src/App.jsx`

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before backend work: the
service seam, Supabase schema, migration strategy, security model, Base44 exit
plan, testing requirements, and production-cutover rules.

## Layout

- `src/pages/` — route screens
- `src/components/` — feature components; `src/components/ui/` — shadcn primitives (do not hand-edit style conventions there)
- `src/lib/` — shared logic (`tonight.js` = event lifecycle + ranking, `nightlife.js` = geo/constants, `roles.js` = role constants)
- `src/api/` — Base44 client (retired at the end of the migration)
- `src/services/` — the provider seam: one folder per domain, `{types,base44,supabase,index}.ts`. Components talk ONLY to `@/services/<domain>`.
- `src/hooks/` — shared hooks
- `supabase/migrations/` — target schema (deterministic order); `supabase/functions/` — Deno Edge Functions
- `scripts/migration/` — Base44 → Supabase data migration + reconciliation tooling
- `entities/` — Base44 entity schemas (reference only; retired with Base44)
- `functions/` — Base44 Deno functions (reference only; replaced by `supabase/functions/`)

## Rules

- **Server-side authorization only.** Client role checks (`RoleRoute`, `useActivatedRoles`)
  are UX, never security. RLS is the real boundary; privileged writes (coins,
  roles, verification, featured, user status) go through Edge Functions.
- **Do not add new Base44 dependencies** — entities, functions, SDK usage, or
  Base44 storage/media URLs. New backend capability is built on Supabase.
- **Never expose** the Supabase service-role key, DB credentials, or JWT secrets
  to the browser. No Supabase/Base44 calls outside `src/services/*`.
- **Real data only.** No fabricated check-ins / views / trending / availability.
  Missing data → empty state.
- **One ranking implementation** (`src/lib/tonight.js` `rankTonight`). Sponsored
  placement is capped and always flagged, never disguised as organic.
- Event status has three independent axes: publication, lifecycle (derived from
  timestamps), verification. Never conflate them.
- Run the quality gate before finishing (see below). Add tests for business
  logic in `src/lib/**/*.test.js` and per-domain tests alongside each provider.

## Commands

```
npm ci
npm run dev              # local dev
npm run build            # production build

# Quality gate (CI runs all of this on Linux — see .github/workflows/ci.yml)
npm run lint
npm run typecheck:services
npm test                 # vitest — business logic
npm run test:rls         # RLS/policy suite (in-process Postgres, no Docker)

# Stack-backed (need `npx supabase start`; integration blocks auto-skip without it)
npm run test:auth
npm run test:profiles
npm run test:venues
npm run test:events
npm run test:artists
npm run test:social
npm run test:content
npm run test:checkins
npm run test:rewards
npm run test:storage
npm run test:businesses
npm run test:verification
npm run test:bookings
npm run test:subscriptions
npm run test:promotions
npm run test:tonight
npm run test:functions
npm run test:migration
npx supabase db lint
```
