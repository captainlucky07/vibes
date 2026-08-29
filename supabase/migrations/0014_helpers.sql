-- Authorization helpers (blueprint §4). All STABLE, all keyed on auth.uid().
-- RLS policies (0017) and guard triggers (0015) call these — never a client claim.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'admin'
  )
$$;

create or replace function public.is_moderator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() or exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'moderator'
  )
$$;

-- The caller's membership role in a given business, or null.
create or replace function public.business_member_of(biz uuid)
returns public.member_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.business_members
  where business_id = biz and user_id = auth.uid()
$$;

-- True when the caller is a member (any role) of the business that owns venue v.
create or replace function public.owns_venue(v uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.venues jn
    join public.business_members bm on bm.business_id = jn.business_id
    where jn.id = v and bm.user_id = auth.uid()
  )
$$;

-- Extend is_privileged_writer (defined in 0003 without the is_admin term).
-- MUST stay SECURITY INVOKER: it reads `current_user`, which inside a SECURITY
-- DEFINER function would always resolve to the owner (postgres) and make every
-- caller look privileged, defeating the guard triggers in 0015. The is_admin()
-- term is itself SECURITY DEFINER, so the user_roles lookup still bypasses RLS.
create or replace function public.is_privileged_writer()
returns boolean
language sql
stable
set search_path = public
as $$
  select current_user in ('service_role','postgres','supabase_admin','supabase_auth_admin')
      or public.is_admin()
$$;
