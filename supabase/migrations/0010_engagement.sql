-- Engagement: check-ins (server-written) and the append-only coin ledger.

create table public.check_ins (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  user_name       text,
  venue_id        uuid not null references public.venues(id)   on delete restrict,
  venue_name      text,
  event_id        uuid references public.events(id) on delete set null,
  verified        boolean not null default false,
  method          public.checkin_method not null default 'manual',
  lat             double precision,
  lng             double precision,
  coins_awarded   integer not null default 0,
  -- concrete local calendar day, filled by trigger at insert (immutable value,
  -- so it can back a partial unique index).
  checkin_local_day date not null default (now() at time zone 'Africa/Johannesburg')::date,
  created_at      timestamptz not null default now()
);

create or replace function public.set_checkin_local_day()
returns trigger
language plpgsql
as $$
declare tz text;
begin
  select coalesce(v.timezone, 'Africa/Johannesburg') into tz
  from public.venues v where v.id = new.venue_id;
  new.checkin_local_day := (new.created_at at time zone coalesce(tz, 'Africa/Johannesburg'))::date;
  return new;
end;
$$;
create trigger check_ins_local_day
  before insert on public.check_ins
  for each row execute function public.set_checkin_local_day();

-- one reward-bearing check-in per user per venue per local calendar day
create unique index check_ins_one_reward_per_day
  on public.check_ins (user_id, venue_id, checkin_local_day)
  where coins_awarded > 0;
create index check_ins_venue_idx    on public.check_ins (venue_id);
create index check_ins_event_idx    on public.check_ins (event_id);
create index check_ins_venue_ts_idx on public.check_ins (venue_id, created_at desc);
create index check_ins_user_idx     on public.check_ins (user_id);

-- Append-only ledger. Balance is derived from this, never trusted from a client.
-- No update/delete RLS policy (0017) AND a hard trigger (0015) — immutable.
create table public.reward_ledger (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete restrict,
  delta         bigint not null,
  reason        public.reward_reason not null,
  ref_type      text,
  ref_id        uuid,
  balance_after bigint not null,
  created_at    timestamptz not null default now(),
  constraint reward_ledger_balance_nonneg check (balance_after >= 0)
);
create index reward_ledger_user_ts_idx on public.reward_ledger (user_id, created_at desc);
