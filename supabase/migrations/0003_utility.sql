-- Shared helpers with no table dependencies.

-- Maintains updated_at on every table that attaches this trigger.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- True when the current writer is the service role (Edge Functions / server) or
-- a migration/superuser context. Used by the protected-column guards so that
-- sanctioned server code can set privileged fields while client sessions cannot.
-- (Defined here without the is_admin() term; 0014 replaces it to add is_admin.)
create or replace function public.is_privileged_writer()
returns boolean
language sql
stable
as $$
  select current_user in ('service_role','postgres','supabase_admin','supabase_auth_admin')
$$;
