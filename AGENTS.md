# VIBES

Real-time nightlife discovery, social and commerce platform. The primary question
it answers: **what is happening tonight?**

## Stack (current)

- **Frontend:** React 18 + Vite 6 SPA, React Router 6, Tailwind + shadcn/ui, TanStack Query
- **Backend (being migrated off):** Base44 platform — managed Postgres + auth + file
  storage + Deno functions. See `docs/` for the independence migration plan.
- Entry: `index.html` → `src/main.jsx` → `src/App.jsx`

## Layout

- `src/pages/` — route screens
- `src/components/` — feature components; `src/components/ui/` — shadcn primitives (do not hand-edit style conventions there)
- `src/lib/` — shared logic (`tonight.js` = event lifecycle + ranking, `nightlife.js` = geo/constants, `roles.js` = role constants)
- `src/api/` — data-access clients
- `src/hooks/` — shared hooks
- `entities/` — entity schemas (Base44 format for now; becomes migrations in Phase 1)
- `functions/` — server functions (Deno; the only place privileged writes happen)

## Rules

- **Server-side authorization only.** Client role checks (`RoleRoute`, `useActivatedRoles`)
  are UX, never security. Privileged writes (coins, roles, verification, featured,
  user status) go through `functions/`.
- **Real data only.** No fabricated check-ins / views / trending / availability.
  Missing data → empty state.
- **One ranking implementation** (`src/lib/tonight.js` `rankTonight`). Sponsored
  placement is capped and always flagged, never disguised as organic.
- Event status has three independent axes: publication, lifecycle (derived from
  timestamps), verification. Never conflate them.
- Run `npm run lint` and `npm run build` before finishing. Add tests for business
  logic in `src/lib/**/*.test.js`.

## Commands

```
npm install
npm run dev        # local dev
npm run build      # production build
npm run lint
npm run test       # vitest
```
