-- TEST fixtures. Inserted as the superuser (bypasses RLS) after all migrations.
-- Fixed UUIDs so the tests can reference them. All ids are valid 32-hex-digit
-- UUIDs; the leading letter just labels the entity kind in test output.
--   users     00000000-…-0000000000NN
--   business  bbbbbbbb-…              venue  cccccccc-…   post  dddddddd-…
--   event     eeeeeeee-…              artist aaaaaaaa-…    verif ffffffff-…

-- ---- auth users (trigger creates a bare profiles row for each) ----
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000001','admin@vibes.test','{"display_name":"Admin"}'),
  ('00000000-0000-0000-0000-000000000002','mod@vibes.test','{"display_name":"Mod"}'),
  ('00000000-0000-0000-0000-000000000003','owner1@vibes.test','{"display_name":"Owner One"}'),
  ('00000000-0000-0000-0000-000000000004','staff1@vibes.test','{"display_name":"Staff One"}'),
  ('00000000-0000-0000-0000-000000000005','owner2@vibes.test','{"display_name":"Owner Two"}'),
  ('00000000-0000-0000-0000-000000000006','artist@vibes.test','{"display_name":"Artist User"}'),
  ('00000000-0000-0000-0000-000000000007','promoter@vibes.test','{"display_name":"Promoter User"}'),
  ('00000000-0000-0000-0000-000000000008','staffpro@vibes.test','{"display_name":"Staff Pro User"}'),
  ('00000000-0000-0000-0000-000000000009','normal@vibes.test','{"display_name":"Normal User"}'),
  ('00000000-0000-0000-0000-000000000010','normal2@vibes.test','{"display_name":"Normal Two"}');

-- fill a couple of profile fields (as superuser)
update public.profiles set city = 'Pretoria' where id = '00000000-0000-0000-0000-000000000009';

-- ---- platform roles ----
insert into public.user_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000001','admin'),
  ('00000000-0000-0000-0000-000000000002','moderator');

-- ---- businesses + members ----
insert into public.businesses (id, legal_name, business_type, verification_status) values
  ('bbbbbbbb-0000-0000-0000-000000000001','Biz One (Pty) Ltd','club','verified'),
  ('bbbbbbbb-0000-0000-0000-000000000002','Biz Two (Pty) Ltd','lounge','none');

insert into public.business_members (business_id, user_id, role) values
  ('bbbbbbbb-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','business_owner'),
  ('bbbbbbbb-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000004','business_staff'),
  ('bbbbbbbb-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005','business_owner');

insert into public.business_applications (id, business_id, status) values
  ('bbbbbbbb-0000-0000-0000-00000000a001','bbbbbbbb-0000-0000-0000-000000000001','submitted');

-- ---- venues ----
insert into public.venues (id, business_id, name, type, city, lat, lng) values
  ('cccccccc-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001','Venue One','club','Pretoria',-25.75,28.19),
  ('cccccccc-0000-0000-0000-000000000002','bbbbbbbb-0000-0000-0000-000000000002','Venue Two','lounge','Johannesburg',-26.20,28.04);

-- ---- events ----
insert into public.events (id, kind, venue_id, title, start_at, publication_status) values
  ('eeeeeeee-0000-0000-0000-000000000001','venue','cccccccc-0000-0000-0000-000000000001','Published Night', now() + interval '2 hours','published'),
  ('eeeeeeee-0000-0000-0000-000000000002','venue','cccccccc-0000-0000-0000-000000000001','Draft Night', now() + interval '1 day','draft');

-- ---- professional profiles ----
insert into public.artists (id, user_id, stage_name) values
  ('aaaaaaaa-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000006','DJ Test');
insert into public.promoter_profiles (id, user_id, organization_name) values
  ('aaaaaaaa-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000007','Test Promotions');
insert into public.staff_profiles (id, user_id, full_name) values
  ('aaaaaaaa-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000008','Test Waiter');

-- ---- social ----
insert into public.posts (id, author_id, status, caption) values
  ('dddddddd-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000009','active','post by normal'),
  ('dddddddd-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','active','post by normal2');

-- ---- verification ----
insert into public.verification_requests (id, subject_type, subject_id, status) values
  ('ffffffff-0000-0000-0000-000000000001','business','bbbbbbbb-0000-0000-0000-000000000001','pending');
insert into public.verification_documents (id, request_id, uploaded_by, storage_path, doc_type) values
  ('ffffffff-0000-0000-0000-000000000002','ffffffff-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','verification-docs/vr001/id.pdf','id_copy');

-- ---- catalogs ----
insert into public.subscription_plans (code, name, price_zar) values
  ('free','Free',0),('pro','Pro',499);
insert into public.promotion_products (code, name, price_zar) values
  ('boost_event','Boost Event',150);

-- ---- opening coin balance (ledger is the source of truth) ----
insert into public.reward_ledger (user_id, delta, reason, balance_after) values
  ('00000000-0000-0000-0000-000000000009', 30, 'adjustment', 30);
update public.profiles set coin_balance = 30 where id = '00000000-0000-0000-0000-000000000009';
