-- Seed data loaded by `supabase db reset` (config.toml -> [db.seed]).
--
-- CATALOG DATA ONLY. No users, no businesses, no venues, no demo content.
-- Everything here is platform-owned reference data that the app expects to
-- exist on a fresh database. Safe to run repeatedly (idempotent upserts).
--
-- Test fixtures for the RLS suite live in supabase/tests/rls/_seed.sql and are
-- NOT loaded here.

-- ---- subscription plans (business tiers) ----
insert into public.subscription_plans
  (code, name, description, price_zar, billing_period, max_events, featured_slots,
   analytics_access, priority_support, status, sort_order)
values
  ('free',    'Free',    'Get listed and manage one venue.',                0.00,  'monthly', 2,  0, false, false, 'active', 0),
  ('pro',     'Pro',     'For active venues running regular events.',       499.00, 'monthly', 20, 1, true,  false, 'active', 1),
  ('premium', 'Premium', 'Maximum reach, featured placement and support.',  1499.00,'monthly', 100,5, true,  true,  'active', 2)
on conflict (code) do update set
  name             = excluded.name,
  description      = excluded.description,
  price_zar        = excluded.price_zar,
  billing_period   = excluded.billing_period,
  max_events       = excluded.max_events,
  featured_slots   = excluded.featured_slots,
  analytics_access = excluded.analytics_access,
  priority_support = excluded.priority_support,
  status           = excluded.status,
  sort_order       = excluded.sort_order;

-- ---- promotion products (paid campaign types) ----
insert into public.promotion_products
  (code, name, description, price_zar, billing_period, status, sort_order)
values
  ('boost_event',   'Boost Event',    'Promote a single event in discovery for its run.', 150.00, 'per_campaign', 'active', 0),
  ('feature_venue', 'Feature Venue',  'Featured venue placement for a fixed window.',      500.00, 'per_campaign', 'active', 1),
  ('city_takeover', 'City Takeover',  'Top-of-feed placement across a city for a weekend.',1200.00,'per_campaign', 'active', 2)
on conflict (code) do update set
  name           = excluded.name,
  description    = excluded.description,
  price_zar      = excluded.price_zar,
  billing_period = excluded.billing_period,
  status         = excluded.status,
  sort_order     = excluded.sort_order;
