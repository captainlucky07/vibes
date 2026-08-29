-- Controlled vocabularies (blueprint §2). Free-text status/role columns are
-- never used.

create type public.user_status         as enum ('active','suspended','banned','deactivated');
create type public.member_role          as enum ('business_owner','business_staff');
create type public.platform_role        as enum ('admin','moderator');

create type public.venue_type           as enum ('club','lounge','restaurant','bar');
create type public.event_kind           as enum ('venue','community');
create type public.publication_status   as enum ('draft','published','unpublished','cancelled','completed');

create type public.verification_status  as enum ('none','pending','under_review','more_info','verified','rejected','suspended');
create type public.app_status           as enum ('draft','submitted','under_review','more_info','approved','rejected','suspended');
create type public.subject_type         as enum ('business','artist','promoter','staff');
create type public.doc_status           as enum ('uploaded','reviewed','rejected');

create type public.follow_target        as enum ('venue','artist','event','user');
create type public.post_status          as enum ('active','hidden','removed');
create type public.comment_status       as enum ('active','removed');
create type public.review_status        as enum ('active','hidden');
create type public.media_kind           as enum ('photo','video','none');

create type public.ea_billing           as enum ('headliner','co_headliner','support','guest');
create type public.ea_status            as enum ('pending','confirmed','declined','withdrawn');
create type public.staff_assoc_status   as enum ('none','pending','approved','rejected');

create type public.checkin_method       as enum ('qr','geo','manual');
create type public.reward_reason        as enum ('check_in','referral','adjustment','promo');

create type public.plan_code            as enum ('free','pro','premium');
create type public.billing_period       as enum ('monthly','yearly');
create type public.catalog_status       as enum ('active','archived');
create type public.sub_status           as enum ('active','requested','trialing','past_due','cancelled','expired');
create type public.campaign_status      as enum ('draft','pending_payment','active','paused','completed','rejected');
create type public.booking_status       as enum ('pending','confirmed','declined','cancelled','completed','no_show');
