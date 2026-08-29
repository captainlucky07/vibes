-- Commerce catalogs + a business's subscription, campaigns, and bookings.

create table public.subscription_plans (
  id             uuid primary key default gen_random_uuid(),
  code           public.plan_code not null,
  name           text not null,
  description    text,
  price_zar      numeric(10,2) not null default 0,
  billing_period public.billing_period not null default 'monthly',
  features       text[] not null default '{}',
  max_events     integer not null default 0,
  featured_slots integer not null default 0,
  analytics_access boolean not null default false,
  priority_support boolean not null default false,
  status         public.catalog_status not null default 'active',
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (code)
);
create index subscription_plans_status_idx on public.subscription_plans (status, sort_order);
create trigger subscription_plans_set_updated_at
  before update on public.subscription_plans for each row execute function public.set_updated_at();

create table public.promotion_products (
  id             uuid primary key default gen_random_uuid(),
  code           text not null,
  name           text not null,
  description    text,
  price_zar      numeric(10,2) not null default 0,
  billing_period text not null default 'per_campaign',
  features       text[] not null default '{}',
  limits         text,
  status         public.catalog_status not null default 'active',
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (code)
);
create index promotion_products_status_idx on public.promotion_products (status, sort_order);
create trigger promotion_products_set_updated_at
  before update on public.promotion_products for each row execute function public.set_updated_at();

create table public.business_subscriptions (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id) on delete cascade,
  plan_id            uuid not null references public.subscription_plans(id) on delete restrict,
  status             public.sub_status not null default 'requested',
  started_at         timestamptz,
  renews_at          timestamptz,
  requested_at       timestamptz,
  current_period_end timestamptz,
  billing_history    jsonb not null default '[]',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index business_subscriptions_one_active
  on public.business_subscriptions (business_id)
  where status in ('active','trialing','past_due');
create index business_subscriptions_biz_idx    on public.business_subscriptions (business_id);
create index business_subscriptions_status_idx on public.business_subscriptions (status);
create trigger business_subscriptions_set_updated_at
  before update on public.business_subscriptions for each row execute function public.set_updated_at();

create table public.campaigns (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses(id) on delete cascade,
  venue_id       uuid references public.venues(id) on delete set null,
  event_id       uuid references public.events(id) on delete set null,
  product_id     uuid references public.promotion_products(id) on delete restrict,
  campaign_type  text not null,
  objective      text,
  budget_zar     numeric(10,2) not null default 0,
  price_zar      numeric(10,2) not null default 0,
  start_date     date,
  end_date       date,
  target_location text,
  target_audience text,
  age_target     text,
  status         public.campaign_status not null default 'draft',
  admin_feedback text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint campaigns_date_chk check (end_date is null or start_date is null or end_date >= start_date)
);
create index campaigns_biz_idx    on public.campaigns (business_id);
create index campaigns_status_idx on public.campaigns (status);
create index campaigns_window_idx on public.campaigns (status, start_date, end_date);
create trigger campaigns_set_updated_at
  before update on public.campaigns for each row execute function public.set_updated_at();

create table public.bookings (
  id                  uuid primary key default gen_random_uuid(),
  venue_id            uuid not null references public.venues(id) on delete restrict,
  event_id            uuid references public.events(id) on delete set null,
  customer_id         uuid references public.profiles(id) on delete set null,
  customer_name       text not null,
  customer_phone      text,
  customer_email      text,
  booking_date        date not null,
  booking_time        time,
  package_name        text,
  guests              integer not null default 1,
  preferred_staff_id  uuid references public.staff_profiles(id) on delete set null,
  preferred_staff_name text,
  status              public.booking_status not null default 'pending',
  reference           text not null,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (reference),
  constraint bookings_guests_chk check (guests > 0)
);
create index bookings_venue_idx     on public.bookings (venue_id);
create index bookings_venue_date_idx on public.bookings (venue_id, booking_date);
create index bookings_status_idx    on public.bookings (status);
create index bookings_customer_idx  on public.bookings (customer_id);
create trigger bookings_set_updated_at
  before update on public.bookings for each row execute function public.set_updated_at();
