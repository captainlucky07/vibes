-- Row-level security. RLS is enabled on EVERY table. Default-deny: a verb with
-- no policy is denied for anon + authenticated (service_role has BYPASSRLS and
-- is used only by sanctioned Edge Functions). Policies map 1:1 to blueprint §5.

alter table public.profiles               enable row level security;
alter table public.user_roles             enable row level security;
alter table public.businesses             enable row level security;
alter table public.business_members       enable row level security;
alter table public.business_applications  enable row level security;
alter table public.venues                 enable row level security;
alter table public.events                 enable row level security;
alter table public.artists                enable row level security;
alter table public.promoter_profiles      enable row level security;
alter table public.staff_profiles         enable row level security;
alter table public.event_artists          enable row level security;
alter table public.posts                  enable row level security;
alter table public.comments               enable row level security;
alter table public.likes                  enable row level security;
alter table public.follows                enable row level security;
alter table public.reviews                enable row level security;
alter table public.check_ins              enable row level security;
alter table public.reward_ledger          enable row level security;
alter table public.subscription_plans     enable row level security;
alter table public.promotion_products     enable row level security;
alter table public.business_subscriptions enable row level security;
alter table public.campaigns              enable row level security;
alter table public.bookings               enable row level security;
alter table public.verification_requests  enable row level security;
alter table public.verification_documents enable row level security;
alter table public.moderation_actions     enable row level security;
alter table public.audit_logs             enable row level security;

-- ---------- profiles ----------
create policy profiles_select on public.profiles for select
  using (id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update
  using (public.is_admin()) with check (public.is_admin());
create policy profiles_delete on public.profiles for delete
  using (public.is_admin());
-- (no client INSERT: handle_new_user trigger is security definer)

-- ---------- user_roles ----------  client cannot grant/modify platform roles
create policy user_roles_select on public.user_roles for select
  using (user_id = auth.uid() or public.is_admin());
-- no INSERT / UPDATE / DELETE policy => denied for all client roles

-- ---------- businesses ----------
create policy businesses_select on public.businesses for select
  using (verification_status = 'verified'
         or public.is_admin()
         or public.business_member_of(id) is not null);
create policy businesses_update on public.businesses for update
  using (public.business_member_of(id) = 'business_owner' or public.is_admin())
  with check (public.business_member_of(id) = 'business_owner' or public.is_admin());
create policy businesses_delete on public.businesses for delete
  using (public.is_admin());
-- no INSERT (created via onboarding fn)

-- ---------- business_members ----------
create policy business_members_select on public.business_members for select
  using (public.is_admin() or public.business_member_of(business_id) is not null);
create policy business_members_insert on public.business_members for insert
  with check (public.business_member_of(business_id) = 'business_owner' or public.is_admin());
create policy business_members_update on public.business_members for update
  using (public.business_member_of(business_id) = 'business_owner' or public.is_admin())
  with check (public.business_member_of(business_id) = 'business_owner' or public.is_admin());
create policy business_members_delete on public.business_members for delete
  using (public.business_member_of(business_id) = 'business_owner' or public.is_admin());

-- ---------- business_applications ----------
create policy business_applications_select on public.business_applications for select
  using (public.is_admin() or public.business_member_of(business_id) is not null);
create policy business_applications_insert on public.business_applications for insert
  with check (public.business_member_of(business_id) is not null);
create policy business_applications_update on public.business_applications for update
  using (public.is_admin()
         or (public.business_member_of(business_id) is not null and status in ('draft','more_info')))
  with check (public.is_admin()
         or (public.business_member_of(business_id) is not null and status in ('draft','submitted','more_info')));
create policy business_applications_delete on public.business_applications for delete
  using (public.is_admin());

-- ---------- venues ----------  public read; owner/admin write; guard trigger blocks privileged cols
create policy venues_select on public.venues for select using (true);
create policy venues_insert on public.venues for insert
  with check (public.business_member_of(business_id) is not null);
create policy venues_update on public.venues for update
  using (public.owns_venue(id) or public.is_admin())
  with check (public.owns_venue(id) or public.is_admin());
create policy venues_delete on public.venues for delete
  using (public.is_admin());

-- ---------- events ----------
create policy events_select on public.events for select
  using (publication_status = 'published'
         or public.is_moderator()
         or (venue_id is not null and public.owns_venue(venue_id))
         or promoter_id = auth.uid()
         or host_user_id = auth.uid());
create policy events_insert on public.events for insert
  with check ((venue_id is not null and public.owns_venue(venue_id))
              or promoter_id = auth.uid()
              or (kind = 'community' and host_user_id = auth.uid()));
create policy events_update on public.events for update
  using (public.is_moderator()
         or (venue_id is not null and public.owns_venue(venue_id))
         or promoter_id = auth.uid()
         or host_user_id = auth.uid())
  with check (public.is_moderator()
         or (venue_id is not null and public.owns_venue(venue_id))
         or promoter_id = auth.uid()
         or host_user_id = auth.uid());
create policy events_delete on public.events for delete
  using (public.is_moderator()
         or (venue_id is not null and public.owns_venue(venue_id))
         or promoter_id = auth.uid()
         or host_user_id = auth.uid());

-- ---------- artists / promoter_profiles / staff_profiles ----------
create policy artists_select on public.artists for select using (true);
create policy artists_insert on public.artists for insert with check (user_id = auth.uid());
create policy artists_update on public.artists for update
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy artists_delete on public.artists for delete
  using (user_id = auth.uid() or public.is_admin());

create policy promoter_profiles_select on public.promoter_profiles for select using (true);
create policy promoter_profiles_insert on public.promoter_profiles for insert with check (user_id = auth.uid());
create policy promoter_profiles_update on public.promoter_profiles for update
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy promoter_profiles_delete on public.promoter_profiles for delete
  using (user_id = auth.uid() or public.is_admin());

create policy staff_profiles_select on public.staff_profiles for select using (true);
create policy staff_profiles_insert on public.staff_profiles for insert with check (user_id = auth.uid());
create policy staff_profiles_update on public.staff_profiles for update
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy staff_profiles_delete on public.staff_profiles for delete
  using (user_id = auth.uid() or public.is_admin());

-- ---------- event_artists ----------
create policy event_artists_select on public.event_artists for select using (true);
create policy event_artists_insert on public.event_artists for insert
  with check (
    requested_by = auth.uid()
    and (
      public.owns_venue((select e.venue_id from public.events e where e.id = event_id))
      or (select e.promoter_id from public.events e where e.id = event_id) = auth.uid()
    )
  );
create policy event_artists_update on public.event_artists for update
  using (requested_by = auth.uid() or public.is_admin())
  with check (requested_by = auth.uid() or public.is_admin());
create policy event_artists_delete on public.event_artists for delete
  using (requested_by = auth.uid() or public.is_admin());

-- ---------- posts ----------
create policy posts_select on public.posts for select
  using (status = 'active' or author_id = auth.uid() or public.is_moderator());
create policy posts_insert on public.posts for insert with check (author_id = auth.uid());
create policy posts_update on public.posts for update
  using (author_id = auth.uid() or public.is_moderator())
  with check (author_id = auth.uid() or public.is_moderator());
create policy posts_delete on public.posts for delete
  using (author_id = auth.uid() or public.is_moderator());

-- ---------- comments ----------
create policy comments_select on public.comments for select
  using (status = 'active' or author_id = auth.uid() or public.is_moderator());
create policy comments_insert on public.comments for insert with check (author_id = auth.uid());
create policy comments_update on public.comments for update
  using (author_id = auth.uid() or public.is_moderator())
  with check (author_id = auth.uid() or public.is_moderator());
create policy comments_delete on public.comments for delete
  using (author_id = auth.uid() or public.is_moderator());

-- ---------- likes / follows ----------
create policy likes_select on public.likes for select using (true);
create policy likes_insert on public.likes for insert with check (user_id = auth.uid());
create policy likes_delete on public.likes for delete
  using (user_id = auth.uid() or public.is_admin());

create policy follows_select on public.follows for select using (true);
create policy follows_insert on public.follows for insert with check (follower_id = auth.uid());
create policy follows_delete on public.follows for delete
  using (follower_id = auth.uid() or public.is_admin());

-- ---------- reviews ----------  (Phase 8 adds a verified-check-in eligibility test)
create policy reviews_select on public.reviews for select
  using (status = 'active' or author_id = auth.uid() or public.is_moderator());
create policy reviews_insert on public.reviews for insert with check (author_id = auth.uid());
create policy reviews_update on public.reviews for update
  using (author_id = auth.uid() or public.is_moderator())
  with check (author_id = auth.uid() or public.is_moderator());
create policy reviews_delete on public.reviews for delete
  using (author_id = auth.uid() or public.is_moderator());

-- ---------- check_ins ----------  server-written only
create policy check_ins_select on public.check_ins for select using (true);
create policy check_ins_delete on public.check_ins for delete
  using (user_id = auth.uid() or public.is_admin());
-- no INSERT / UPDATE policy => denied for clients (awardCheckInCoins fn writes)

-- ---------- reward_ledger ----------  read-own; append-only; service-only writes
create policy reward_ledger_select on public.reward_ledger for select
  using (user_id = auth.uid() or public.is_admin());
-- no INSERT / UPDATE / DELETE policy (+ immutability trigger in 0015)

-- ---------- subscription_plans / promotion_products ----------  admin-managed
create policy subscription_plans_select on public.subscription_plans for select using (true);
create policy subscription_plans_write on public.subscription_plans for all
  using (public.is_admin()) with check (public.is_admin());

create policy promotion_products_select on public.promotion_products for select using (true);
create policy promotion_products_write on public.promotion_products for all
  using (public.is_admin()) with check (public.is_admin());

-- ---------- business_subscriptions ----------
create policy business_subscriptions_select on public.business_subscriptions for select
  using (public.is_admin() or public.business_member_of(business_id) is not null);
create policy business_subscriptions_insert on public.business_subscriptions for insert
  with check (public.business_member_of(business_id) = 'business_owner' and status = 'requested');
create policy business_subscriptions_update on public.business_subscriptions for update
  using (public.is_admin() or public.business_member_of(business_id) = 'business_owner')
  with check (public.is_admin()
              or (public.business_member_of(business_id) = 'business_owner'
                  and status in ('requested','cancelled')));
create policy business_subscriptions_delete on public.business_subscriptions for delete
  using (public.is_admin());

-- ---------- campaigns ----------
create policy campaigns_select on public.campaigns for select
  using (public.is_admin() or public.business_member_of(business_id) is not null);
create policy campaigns_insert on public.campaigns for insert
  with check (public.business_member_of(business_id) is not null);
create policy campaigns_update on public.campaigns for update
  using (public.is_admin()
         or (public.business_member_of(business_id) is not null and status in ('draft','rejected')))
  with check (public.is_admin()
         or (public.business_member_of(business_id) is not null
             and status in ('draft','rejected','pending_payment')));
create policy campaigns_delete on public.campaigns for delete
  using (public.is_admin()
         or (public.business_member_of(business_id) is not null and status = 'draft'));

-- ---------- bookings ----------
create policy bookings_select on public.bookings for select
  using (public.is_admin() or public.owns_venue(venue_id) or customer_id = auth.uid());
create policy bookings_insert on public.bookings for insert
  with check (public.owns_venue(venue_id) or customer_id = auth.uid());
create policy bookings_update on public.bookings for update
  using (public.is_admin() or public.owns_venue(venue_id) or customer_id = auth.uid())
  with check (public.is_admin() or public.owns_venue(venue_id) or customer_id = auth.uid());
create policy bookings_delete on public.bookings for delete
  using (public.is_admin());

-- ---------- verification_requests ----------
create policy verification_requests_select on public.verification_requests for select
  using (public.is_admin() or public.owns_verification_subject(verification_requests));
create policy verification_requests_insert on public.verification_requests for insert
  with check (public.owns_verification_subject(verification_requests) and status = 'pending');
create policy verification_requests_update on public.verification_requests for update
  using (public.is_admin()
         or (public.owns_verification_subject(verification_requests) and status = 'more_info'))
  with check (public.is_admin()
         or (public.owns_verification_subject(verification_requests) and status in ('pending','more_info')));
create policy verification_requests_delete on public.verification_requests for delete
  using (public.is_admin());

-- ---------- verification_documents ----------  NEVER public
create policy verification_documents_select on public.verification_documents for select
  using (uploaded_by = auth.uid() or public.is_admin());
create policy verification_documents_insert on public.verification_documents for insert
  with check (uploaded_by = auth.uid()
              and exists (select 1 from public.verification_requests r
                          where r.id = request_id and public.owns_verification_subject(r)));
create policy verification_documents_delete on public.verification_documents for delete
  using (public.is_admin()
         or (uploaded_by = auth.uid() and status = 'uploaded'));
-- no UPDATE policy

-- ---------- moderation_actions / audit_logs ----------  server-written only
create policy moderation_actions_select on public.moderation_actions for select
  using (public.is_moderator());
create policy audit_logs_select on public.audit_logs for select
  using (public.is_admin());
-- no INSERT / UPDATE / DELETE policy on either
