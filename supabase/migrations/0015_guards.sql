-- Protected-column enforcement. RLS is row-level; these BEFORE UPDATE triggers
-- make specific columns unwritable by client sessions even on rows the client
-- may otherwise update. Sanctioned server code (service role) and admins pass.

-- profiles: status, coin_balance are server-owned.
create or replace function public.guard_profiles()
returns trigger language plpgsql as $$
begin
  if public.is_privileged_writer() then return new; end if;
  if new.status       is distinct from old.status       then raise exception 'profiles.status is server-controlled'; end if;
  if new.coin_balance is distinct from old.coin_balance then raise exception 'profiles.coin_balance is server-controlled'; end if;
  if new.is_verified  is distinct from old.is_verified  then raise exception 'profiles.is_verified is server-controlled'; end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profiles();

-- businesses: verification_status is server-owned.
create or replace function public.guard_businesses()
returns trigger language plpgsql as $$
begin
  if public.is_privileged_writer() then return new; end if;
  if new.verification_status is distinct from old.verification_status
    then raise exception 'businesses.verification_status is server-controlled'; end if;
  return new;
end $$;
create trigger businesses_guard before update on public.businesses
  for each row execute function public.guard_businesses();

-- venues: verified / verification_type / featured / subscription_tier / business_id.
create or replace function public.guard_venues()
returns trigger language plpgsql as $$
begin
  if public.is_privileged_writer() then return new; end if;
  if new.verified          is distinct from old.verified          then raise exception 'venues.verified is server-controlled'; end if;
  if new.verification_type is distinct from old.verification_type then raise exception 'venues.verification_type is server-controlled'; end if;
  if new.featured          is distinct from old.featured          then raise exception 'venues.featured is server-controlled'; end if;
  if new.subscription_tier is distinct from old.subscription_tier then raise exception 'venues.subscription_tier is server-controlled'; end if;
  if new.business_id       is distinct from old.business_id       then raise exception 'venues.business_id cannot be reassigned'; end if;
  return new;
end $$;
create trigger venues_guard before update on public.venues
  for each row execute function public.guard_venues();

-- events: featured is server-owned.
create or replace function public.guard_events()
returns trigger language plpgsql as $$
begin
  if public.is_privileged_writer() then return new; end if;
  if new.featured is distinct from old.featured then raise exception 'events.featured is server-controlled'; end if;
  return new;
end $$;
create trigger events_guard before update on public.events
  for each row execute function public.guard_events();

-- professional profiles: verification_status may only self-transition
-- none|rejected -> pending; everything else is server-controlled.
create or replace function public.guard_pro_verification()
returns trigger language plpgsql as $$
begin
  if public.is_privileged_writer() then return new; end if;
  if new.verification_status is distinct from old.verification_status then
    if not (old.verification_status in ('none','rejected') and new.verification_status = 'pending') then
      raise exception '%.verification_status transition not permitted', tg_table_name;
    end if;
  end if;
  return new;
end $$;
create trigger artists_verif_guard before update on public.artists
  for each row execute function public.guard_pro_verification();
create trigger promoter_profiles_verif_guard before update on public.promoter_profiles
  for each row execute function public.guard_pro_verification();
create trigger staff_profiles_verif_guard before update on public.staff_profiles
  for each row execute function public.guard_pro_verification();

-- staff_profiles: association_status / approved_by / approved_at are set by the
-- respondStaffAssociation fn (venue owner / admin), not the staff member.
create or replace function public.guard_staff_assoc()
returns trigger language plpgsql as $$
begin
  if public.is_privileged_writer() then return new; end if;
  -- a staff member may request (set venue + status -> pending) or clear it
  if new.association_status is distinct from old.association_status then
    if not (new.association_status in ('pending','none')) then
      raise exception 'staff_profiles.association_status is set by the venue';
    end if;
  end if;
  if new.approved_by is distinct from old.approved_by
    or new.approved_at is distinct from old.approved_at
    then raise exception 'staff_profiles approval fields are server-controlled'; end if;
  return new;
end $$;
create trigger staff_profiles_assoc_guard before update on public.staff_profiles
  for each row execute function public.guard_staff_assoc();

-- business_members: role may only be changed by a business_owner of that
-- business (or server) — prevents staff -> owner self-escalation.
create or replace function public.guard_business_member_role()
returns trigger language plpgsql as $$
begin
  if public.is_privileged_writer() then return new; end if;
  if new.role is distinct from old.role then
    if public.business_member_of(new.business_id) is distinct from 'business_owner' then
      raise exception 'only a business owner may change member roles';
    end if;
  end if;
  if new.business_id is distinct from old.business_id or new.user_id is distinct from old.user_id then
    raise exception 'business_members identity is immutable';
  end if;
  return new;
end $$;
create trigger business_members_role_guard before update on public.business_members
  for each row execute function public.guard_business_member_role();

-- reward_ledger: hard immutable. (There is also no UPDATE/DELETE policy in 0017,
-- so client sessions are already blocked; this stops even a service-role or
-- future-policy mistake from mutating history.)
create or replace function public.guard_ledger_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'reward_ledger is append-only';
end $$;
create trigger reward_ledger_no_update before update on public.reward_ledger
  for each row execute function public.guard_ledger_immutable();
create trigger reward_ledger_no_delete before delete on public.reward_ledger
  for each row execute function public.guard_ledger_immutable();

-- audit_logs + moderation_actions: append-only.
create trigger audit_logs_no_update before update on public.audit_logs
  for each row execute function public.guard_ledger_immutable();
create trigger audit_logs_no_delete before delete on public.audit_logs
  for each row execute function public.guard_ledger_immutable();
create trigger moderation_actions_no_update before update on public.moderation_actions
  for each row execute function public.guard_ledger_immutable();
create trigger moderation_actions_no_delete before delete on public.moderation_actions
  for each row execute function public.guard_ledger_immutable();
