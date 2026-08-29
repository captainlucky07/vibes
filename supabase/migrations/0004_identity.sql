-- Identity: profiles (app-facing user record, 1:1 with auth.users) and the
-- platform-role grant table.

create table public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  display_name        text not null default '',
  username            text,
  phone               text,
  date_of_birth       date,
  city                text,
  bio                 text,
  avatar_path         text,
  music_tastes        text[] not null default '{}',
  nightlife_interests text[] not null default '{}',
  budget_preference   text,
  lat                 double precision,
  lng                 double precision,
  -- UI hint only — which dashboard opens. Grants nothing. (blueprint §4)
  primary_role        text not null default 'user',
  -- Server-owned facts. Never client-writable (RLS + guard trigger).
  status              public.user_status not null default 'active',
  coin_balance        bigint not null default 0,
  is_verified         boolean not null default false,
  verification_type   text,
  deactivation_reason text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  constraint profiles_coin_balance_nonneg check (coin_balance >= 0),
  constraint profiles_primary_role_chk check (primary_role in ('user','business','dj','promoter','staff'))
);

create unique index profiles_username_lower_uniq
  on public.profiles (lower(username))
  where username is not null and deleted_at is null;
create index profiles_city_idx    on public.profiles (city) where deleted_at is null;
create index profiles_created_idx on public.profiles (created_at);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Platform roles (admin / moderator). The ONLY source of platform authority.
-- profiles has no role column, so a client literally cannot express "I am admin".
create table public.user_roles (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  role       public.platform_role not null,
  granted_by uuid references public.profiles(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);
create index user_roles_user_idx on public.user_roles (user_id);

-- Public projection of a profile — the fields other people are allowed to see.
-- anon + authenticated read this; the base table is self/admin only (0017).
create view public.profiles_public
  with (security_invoker = off)
as
  select id, display_name, username, avatar_path, city, is_verified, created_at
  from public.profiles
  where deleted_at is null;

-- Mirror an auth.users insert into profiles. Inert until Supabase Auth is wired
-- (Phase 1 Step later); included now because it is part of the schema model.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
