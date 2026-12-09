-- Step 21 (approved 2026-12-08, all 8 recommendations): driver recruiting.
-- Drivers see their own performance record and may switch on "Open to offers" (off by default, after 50 trips and
-- 2 months). Firm admins of approved, active firms see a ranked list of open drivers in bands (no phone, email,
-- photo, plate or current firm before the driver accepts) and send offers to join or to rent. Accepting starts the
-- normal move: approval by the new firm's admin or a platform admin, 7 days notice, then the driver changes firm.
-- Anti-poaching and anti-gaming rules are below. Locked behind its own Compliance question until RURA answers.
-- Same counting and score as lib/recruiting.ts.

-- ── Compliance: recruiting across licensed firms waits for RURA ──
insert into public.compliance_items (id, authority, question, sort)
select 'rura-driver-moves', 'RURA', 'May a licensed firm recruit a driver who works for another licensed firm, and is a notice or release letter needed?', max(sort) + 1
from public.compliance_items where authority = 'RURA';
update public.compliance_items set sort = sort + 1 where authority <> 'RURA';
insert into public.feature_switches (feature, item_id) values ('driverRecruiting', 'rura-driver-moves');

-- ── Settings (platform admins, audited through app_settings) ──
insert into public.app_settings (key, value) values ('recruit', jsonb_build_object(
  'weights', jsonb_build_object('rating', 30, 'completion', 20, 'acceptance', 15, 'cancellations', 15, 'experience', 10, 'safety', 10),
  'minTrips', 50, 'minMonths', 2, 'windowMonths', 6, 'maxOpenOffers', 10, 'offerDays', 7, 'declineWaitDays', 30,
  'noticeDays', 7, 'coolOffDays', 90, 'declineCap', 5)) on conflict (key) do nothing;

create function app.recruit_conf() returns jsonb language sql stable security definer set search_path = '' as $$
  select value from public.app_settings where key = 'recruit'
$$;
revoke execute on function app.recruit_conf() from public, anon, authenticated;

-- ── Incidents count only once a platform admin confirms them against the driver ──
alter table public.incidents add column confirmed_at timestamptz, add column confirmed_by text;
drop trigger audit on public.incidents;
create trigger audit after insert or update or delete on public.incidents for each row
  execute function app.audit('id', 'type,status,notes,archived_at,confirmed_at');

-- ── Drivers: "Open to offers" ──
alter table public.drivers
  add column open_to_offers boolean not null default false,
  add column open_wants text[] not null default '{}' check (open_wants <@ array['join', 'rent']::text[]),
  add column open_zones text[] not null default '{}' check (cardinality(open_zones) <= 10),
  add column open_since timestamptz,
  add column open_blocked_until timestamptz;
alter table public.firms add column recruit_blocked_until timestamptz;

create table public.recruit_offers (
  id text primary key default ('RO-' || substr(md5(gen_random_uuid()::text), 1, 8)),
  firm_id text not null references public.firms (id),
  driver_id text not null references public.drivers (id),
  kind text not null check (kind in ('join', 'rent')),
  car_id text references public.cars (id),
  weekly_rwf integer check (weekly_rwf between 0 and 10000000),
  deposit_rwf integer check (deposit_rwf between 0 and 10000000),
  start_on date,
  note text check (char_length(note) <= 300),
  status text not null default 'open' check (status in ('open', 'accepted', 'declined', 'expired', 'withdrawn')),
  created_by text references public.admins (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  answered_at timestamptz,
  withdraw_reason text check (char_length(withdraw_reason) <= 300),
  constraint recruit_rent_terms check (kind = 'join' or (car_id is not null and weekly_rwf is not null and start_on is not null))
);
create index recruit_offers_driver on public.recruit_offers (driver_id);
create index recruit_offers_firm on public.recruit_offers (firm_id);

create table public.driver_moves (
  id text primary key default ('MV-' || substr(md5(gen_random_uuid()::text), 1, 8)),
  driver_id text not null references public.drivers (id),
  offer_id text references public.recruit_offers (id),
  from_firm text not null references public.firms (id),
  to_firm text not null references public.firms (id),
  kind text not null check (kind in ('join', 'rent')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'done', 'refused')),
  notice_until timestamptz not null,
  decided_by text,
  decided_at timestamptz,
  refuse_reason text check (char_length(refuse_reason) <= 300),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index driver_moves_one_open on public.driver_moves (driver_id) where status in ('pending', 'approved');

alter table public.recruit_offers enable row level security;
alter table public.driver_moves enable row level security;
revoke all on public.recruit_offers, public.driver_moves from public, anon, authenticated;
grant select on public.recruit_offers, public.driver_moves to authenticated;
-- A driver sees offers made to them; a firm admin sees the offers their firm sent; platform admins see all.
create policy "recruit offers" on public.recruit_offers for select to authenticated using (
  app.is_platform() or firm_id = app.admin_firm() or driver_id = app.driver_id());
-- A move is seen by the driver, both firms' admins and platform admins (the old firm sees "Leaving on <date>").
create policy "driver moves" on public.driver_moves for select to authenticated using (
  app.is_platform() or driver_id = app.driver_id() or from_firm = app.admin_firm() or to_firm = app.admin_firm());

create trigger audit after insert or update or delete on public.recruit_offers for each row
  execute function app.audit('id', 'status,kind,car_id,weekly_rwf,deposit_rwf,start_on,note,withdraw_reason');
create trigger audit after insert or update or delete on public.driver_moves for each row
  execute function app.audit('id', 'status,notice_until,decided_by,refuse_reason,done_at');
drop trigger audit on public.drivers;
create trigger audit after insert or update or delete on public.drivers for each row
  execute function app.audit('id', 'name,phone,phone_verified,firm_id,approval,suspend_after_trip,zone,car_id,tip_momo_number,email,archived_at,access_off_at,access_off_reason,must_change_password,temp_password_until,open_to_offers,open_wants,open_zones,open_blocked_until');

-- ── The record ──

/** The counts of a driver's record over the last months (same rules as driverStats in lib/recruiting.ts). */
create function app.driver_stats(p_driver text, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  conf jsonb := app.recruit_conf();
  since timestamptz := p_now - make_interval(months => coalesce((conf ->> 'windowMonths')::int, 6));
  d public.drivers;
  result jsonb;
begin
  select * into d from public.drivers where id = p_driver;
  if d.id is null then return null; end if;
  with mine as (select * from public.trips where driver_id = d.id),
  counted as (
    select * from mine
    where status = 'completed' and voided_at is null and distance_km >= 0.5 and started_at is not null
      and completed_at - started_at >= interval '3 minutes' and completed_at >= since and completed_at <= p_now
  ),
  rated as (
    select c.rider_rating,
      row_number() over (partition by c.rider_id, floor(extract(epoch from c.completed_at) / 2592000) order by c.completed_at) as nth
    from counted c join public.riders r on r.id = c.rider_id
    where c.rider_rating is not null and r.phone_key is distinct from d.phone_key
  ),
  accepted as (
    select status from mine
    where accepted_at >= since and accepted_at <= p_now and ((status = 'completed' and voided_at is null) or status = 'cancelled_by_driver')
  ),
  offers as (
    select status from public.job_offers where driver_id = d.id and created_at >= since and created_at <= p_now and status <> 'pending'
  )
  select jsonb_build_object(
    'trips', (select count(*) from counted),
    'months', coalesce((select floor(extract(epoch from p_now - min(completed_at)) / (30.44 * 86400))::int from mine where status = 'completed'), 0),
    'offersReceived', (select count(*) from offers),
    'offersAccepted', (select count(*) from offers where status = 'accepted'),
    'acceptedTrips', (select count(*) from accepted),
    'completedTrips', (select count(*) from accepted where status = 'completed'),
    'driverCancels', (select count(*) from accepted where status = 'cancelled_by_driver'),
    'ratingSum', coalesce((select sum(rider_rating) from rated where nth <= 3), 0),
    'ratedTrips', (select count(*) from rated where nth <= 3),
    'incidents', (select count(*) from public.incidents i join mine t on t.id = i.trip_id where i.confirmed_at >= since and i.confirmed_at <= p_now),
    'docsOk', not exists (select 1 from public.documents doc where doc.driver_id = d.id and app.document_blocks(doc))
  ) into result;
  return result;
end $$;
revoke execute on function app.driver_stats(text, timestamptz) from public, anon, authenticated;

/** Score 0-100, its parts and band (same formula as driverScore in lib/recruiting.ts). */
create function app.driver_score(s jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  conf jsonb := app.recruit_conf();
  w jsonb := conf -> 'weights';
  adj numeric := round(((s ->> 'ratingSum')::numeric + 4.5 * 20) / ((s ->> 'ratedTrips')::numeric + 20), 2);
  acc numeric := case when (s ->> 'offersReceived')::int > 0 then (s ->> 'offersAccepted')::numeric / (s ->> 'offersReceived')::numeric else 1 end;
  com numeric := case when (s ->> 'acceptedTrips')::int > 0 then (s ->> 'completedTrips')::numeric / (s ->> 'acceptedTrips')::numeric else 1 end;
  per100 numeric := case when (s ->> 'acceptedTrips')::int > 0 then (s ->> 'driverCancels')::numeric / (s ->> 'acceptedTrips')::numeric * 100 else 0 end;
  p_rating numeric; p_completion numeric; p_acceptance numeric; p_cancel numeric; p_exp numeric; p_safety numeric; total numeric;
  meets boolean := (s ->> 'trips')::int >= (conf ->> 'minTrips')::int and (s ->> 'months')::int >= (conf ->> 'minMonths')::int;
begin
  p_rating := round((w ->> 'rating')::numeric * least(1, greatest(0, adj - 4)), 1);
  p_completion := round((w ->> 'completion')::numeric * least(1, greatest(0, (com - 0.85) / 0.15)), 1);
  p_acceptance := round((w ->> 'acceptance')::numeric * least(1, greatest(0, (acc - 0.5) / 0.5)), 1);
  p_cancel := round((w ->> 'cancellations')::numeric * least(1, greatest(0, 1 - per100 / 10)), 1);
  p_exp := round((w ->> 'experience')::numeric / 2 * least((s ->> 'trips')::numeric / 500, 1) + (w ->> 'experience')::numeric / 2 * least((s ->> 'months')::numeric / 12, 1), 1);
  p_safety := round((w ->> 'safety')::numeric * least(1, greatest(0, 1 - (s ->> 'incidents')::numeric / 2)), 1);
  total := round(p_rating + p_completion + p_acceptance + p_cancel + p_exp + p_safety, 1);
  return jsonb_build_object(
    'score', total,
    'band', case when not meets then 'new' when total >= 85 then 'top' when total >= 70 then 'strong' when total >= 50 then 'good' else 'low' end,
    'parts', jsonb_build_object('rating', p_rating, 'completion', p_completion, 'acceptance', p_acceptance, 'cancellations', p_cancel, 'experience', p_exp, 'safety', p_safety),
    'adjustedRating', adj,
    'rating', case when (s ->> 'ratedTrips')::int > 0 then round((s ->> 'ratingSum')::numeric / (s ->> 'ratedTrips')::numeric, 1) end,
    'acceptance', round(acc, 3), 'completion', round(com, 3), 'cancelsPer100', round(per100, 1), 'meetsMinimum', meets);
end $$;
revoke execute on function app.driver_score(jsonb) from public, anon, authenticated;

/** Moves whose notice has ended and that were approved take effect; old offers expire; firms with many declines pause. */
create function app.recruit_tick() returns void language plpgsql security definer set search_path = '' as $$
declare m public.driver_moves; conf jsonb := app.recruit_conf();
begin
  update public.recruit_offers set status = 'expired', answered_at = now() where status = 'open' and expires_at <= now();
  for m in select * from public.driver_moves where status = 'approved' and notice_until <= now() for update loop
    perform set_config('app.reason', 'Move approved and notice ended', true);
    update public.drivers set firm_id = m.to_firm, car_id = null, open_to_offers = false, open_since = null,
      open_blocked_until = now() + make_interval(days => (conf ->> 'coolOffDays')::int)
    where id = m.driver_id;
    update public.driver_moves set status = 'done', done_at = now() where id = m.id;
    perform app.notify((select auth_user_id from public.drivers where id = m.driver_id), 'recruit_move_done', 'You have moved',
      'You now drive with ' || (select name from public.firms where id = m.to_firm) || '.', 'recruit-done-' || m.id, null, '/driver');
  end loop;
  update public.firms f set recruit_blocked_until = now() + interval '30 days'
  where (f.recruit_blocked_until is null or f.recruit_blocked_until < now())
    and (select count(*) from public.recruit_offers o where o.firm_id = f.id and o.status = 'declined' and o.answered_at >= now() - interval '30 days')
        > (conf ->> 'declineCap')::int;
end $$;
revoke execute on function app.recruit_tick() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('flyt-recruit-tick', '*/15 * * * *', 'select app.recruit_tick()');
  end if;
end $$;

-- Notifications for offers and moves.
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'offer_new', 'trip_cancelled_by_rider', 'trip_cancelled_by_ops', 'scheduled_reminder', 'document_expiring_30', 'document_expiring_7', 'document_approved', 'document_rejected',
  'account_approved', 'account_suspended', 'payment_confirmed',
  'driver_assigned', 'driver_arriving', 'driver_arrived', 'trip_started', 'receipt_ready',
  'invoice_sent', 'incident_opened', 'request_waiting', 'chat_message', 'trip_paused_long', 'trip_changed',
  'recruit_offer', 'recruit_answer', 'recruit_move_done'));

create function app.require_recruiting() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.feature_on('driverRecruiting') then
    raise exception 'Recruiting is switched off until RURA answers the Compliance question' using errcode = '42501';
  end if;
end $$;
revoke execute on function app.require_recruiting() from public, anon, authenticated;

/** The signed-in driver's record, score, "Open to offers" settings, offers and move. */
create function public.my_record() returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.drivers; s jsonb;
begin
  select * into d from public.drivers where id = app.driver_id();
  if d.id is null then raise exception 'Sign in as a driver' using errcode = '42501'; end if;
  perform app.recruit_tick();
  s := app.driver_stats(d.id);
  return jsonb_build_object(
    'stats', s, 'score', app.driver_score(s), 'settings', app.recruit_conf(),
    'recruitingOn', app.feature_on('driverRecruiting'),
    'open', jsonb_build_object('on', d.open_to_offers, 'wants', to_jsonb(d.open_wants), 'zones', to_jsonb(d.open_zones), 'since', d.open_since, 'blockedUntil', d.open_blocked_until),
    'offers', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'firmId', o.firm_id, 'firmName', f.name, 'firmType', f.type, 'kind', o.kind, 'carId', o.car_id,
        'car', case when c.id is not null then c.make || ' ' || c.model end, 'weeklyRwf', o.weekly_rwf, 'depositRwf', o.deposit_rwf, 'startOn', o.start_on, 'note', o.note,
        'status', o.status, 'createdAt', o.created_at, 'expiresAt', o.expires_at, 'answeredAt', o.answered_at) order by o.created_at desc)
      from public.recruit_offers o join public.firms f on f.id = o.firm_id left join public.cars c on c.id = o.car_id where o.driver_id = d.id), '[]'::jsonb),
    'move', (select jsonb_build_object('id', m.id, 'status', m.status, 'toFirm', f.name, 'noticeUntil', m.notice_until)
      from public.driver_moves m join public.firms f on f.id = m.to_firm where m.driver_id = d.id and m.status in ('pending', 'approved')));
end $$;
revoke execute on function public.my_record() from public, anon;

/** A driver's record for Ops: platform admins, and the admin of the driver's own firm. */
create function public.driver_record(p_driver text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.drivers; s jsonb;
begin
  select * into d from public.drivers where id = p_driver;
  if d.id is null then raise exception 'No such driver'; end if;
  if not (app.is_platform() or d.firm_id = app.admin_firm()) then raise exception 'Not your driver' using errcode = '42501'; end if;
  s := app.driver_stats(d.id);
  return jsonb_build_object('stats', s, 'score', app.driver_score(s), 'open', d.open_to_offers);
end $$;
revoke execute on function public.driver_record(text) from public, anon;

/** Switch "Open to offers" on or off, with what the driver wants and where. */
create function public.set_open_to_offers(p_on boolean, p_wants text[], p_zones text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.drivers; s jsonb; sc jsonb;
begin
  select * into d from public.drivers where id = app.driver_id() for update;
  if d.id is null then raise exception 'Sign in as a driver' using errcode = '42501'; end if;
  if not p_on then
    perform set_config('app.reason', 'Driver switched Open to offers off', true);
    update public.drivers set open_to_offers = false, open_since = null where id = d.id;
    return;
  end if;
  perform app.require_recruiting();
  if d.approval <> 'approved' or d.archived_at is not null then raise exception 'Only approved drivers can be open to offers'; end if;
  if d.open_blocked_until > now() then raise exception 'You moved firm recently. You can be open to offers again from %', to_char(d.open_blocked_until at time zone 'Africa/Kigali', 'DD Mon YYYY'); end if;
  if exists (select 1 from public.driver_moves where driver_id = d.id and status in ('pending', 'approved')) then raise exception 'You already have a move in progress'; end if;
  if coalesce(cardinality(p_wants), 0) = 0 or not (p_wants <@ array['join', 'rent']::text[]) then raise exception 'Choose what you are open to: join a firm, rent a car, or both'; end if;
  if cardinality(coalesce(p_zones, '{}')) > 10 or exists (select 1 from unnest(coalesce(p_zones, '{}')) z where not exists (select 1 from public.places p where p.id = z)) then raise exception 'Choose up to 10 areas'; end if;
  s := app.driver_stats(d.id);
  sc := app.driver_score(s);
  if not (sc ->> 'meetsMinimum')::boolean then
    raise exception 'You can be open to offers after % trips and % months on Flyt', app.recruit_conf() ->> 'minTrips', app.recruit_conf() ->> 'minMonths';
  end if;
  if not (s ->> 'docsOk')::boolean then raise exception 'Your documents must all be valid first'; end if;
  perform set_config('app.reason', 'Driver switched Open to offers on', true);
  update public.drivers set open_to_offers = true, open_wants = p_wants, open_zones = coalesce(p_zones, '{}'), open_since = coalesce(open_since, now()) where id = d.id;
end $$;
revoke execute on function public.set_open_to_offers(boolean, text[], text[]) from public, anon;

/**
 * Open drivers, best first. Firm admins of approved, active firms: bands Top, Strong and Good only, never their own
 * drivers, and no phone, email or current firm. Platform admins: every open driver with name and firm, read only.
 */
create function public.recruit_list() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  my_firm text := app.admin_firm();
  platform boolean := app.is_platform();
  f public.firms;
  conf jsonb := app.recruit_conf();
begin
  if not platform and my_firm is null then raise exception 'Only firm admins and platform admins' using errcode = '42501'; end if;
  perform app.require_recruiting();
  perform app.recruit_tick();
  if not platform then
    select * into f from public.firms where id = my_firm;
    if f.status <> 'active' then raise exception 'Only active firms can recruit'; end if;
    if f.recruit_blocked_until > now() then
      raise exception 'Recruiting is paused for your firm until % (too many declined offers)', to_char(f.recruit_blocked_until at time zone 'Africa/Kigali', 'DD Mon YYYY');
    end if;
  end if;
  return coalesce((
    select jsonb_agg(row order by (row ->> 'score')::numeric desc, (row ->> 'trips')::int desc)
    from (
      select jsonb_strip_nulls(jsonb_build_object(
        'driverId', d.id,
        'name', case when platform then d.name else
          split_part(btrim(d.name), ' ', 1) || case when btrim(d.name) like '% %' then ' ' || left(regexp_replace(btrim(d.name), '^.* ', ''), 1) || '.' else '' end end,
        'firmName', case when platform then (select name from public.firms where id = d.firm_id) end,
        'band', x.sc ->> 'band', 'score', case when platform then (x.sc ->> 'score')::numeric end,
        'rating', x.sc -> 'rating', 'ratedTrips', x.s -> 'ratedTrips', 'trips', x.s -> 'trips', 'months', x.s -> 'months',
        'completion', x.sc -> 'completion', 'cancelsPer100', x.sc -> 'cancelsPer100',
        'wants', to_jsonb(d.open_wants), 'zones', to_jsonb(d.open_zones),
        'myOffer', (select o.status from public.recruit_offers o where o.firm_id = my_firm and o.driver_id = d.id order by o.created_at desc limit 1),
        'canOffer', not platform
          and not exists (select 1 from public.recruit_offers o where o.firm_id = my_firm and o.driver_id = d.id and o.status = 'open')
          and not exists (select 1 from public.recruit_offers o where o.firm_id = my_firm and o.driver_id = d.id and o.status = 'declined'
                            and o.answered_at > now() - make_interval(days => (conf ->> 'declineWaitDays')::int))
      )) as row
      from public.drivers d
      cross join lateral (select app.driver_stats(d.id) as s) st
      cross join lateral (select st.s as s, app.driver_score(st.s) as sc) x
      where d.open_to_offers and d.approval = 'approved' and d.archived_at is null and d.access_off_at is null
        and (platform or d.firm_id <> my_firm)
        and (platform or (x.sc ->> 'band') in ('top', 'strong', 'good'))
        and not exists (select 1 from public.driver_moves m where m.driver_id = d.id and m.status in ('pending', 'approved'))
    ) ranked
  ), '[]'::jsonb);
end $$;
revoke execute on function public.recruit_list() from public, anon;

/** A firm admin offers an open driver a place to join, or a car to rent (rental firms only). */
create function public.make_recruit_offer(p_driver text, p_kind text, p_car text, p_weekly integer, p_deposit integer, p_start date, p_note text)
returns public.recruit_offers language plpgsql security definer set search_path = '' as $$
declare
  my_firm text := app.admin_firm();
  f public.firms; d public.drivers; o public.recruit_offers;
  conf jsonb := app.recruit_conf();
  sc jsonb;
begin
  if my_firm is null then raise exception 'Only firm admins send offers' using errcode = '42501'; end if;
  perform app.require_recruiting();
  perform app.recruit_tick();
  select * into f from public.firms where id = my_firm;
  if f.status <> 'active' then raise exception 'Only active firms can recruit'; end if;
  if f.recruit_blocked_until > now() then raise exception 'Recruiting is paused for your firm until %', to_char(f.recruit_blocked_until at time zone 'Africa/Kigali', 'DD Mon YYYY'); end if;
  select * into d from public.drivers where id = p_driver for update;
  if d.id is null or not d.open_to_offers or d.approval <> 'approved' or d.archived_at is not null then raise exception 'This driver is not open to offers'; end if;
  if d.firm_id = my_firm then raise exception 'This driver already drives for your firm'; end if;
  sc := app.driver_score(app.driver_stats(d.id));
  if (sc ->> 'band') not in ('top', 'strong', 'good') then raise exception 'This driver is not open to offers'; end if;
  if p_kind not in ('join', 'rent') then raise exception 'Choose Join or Rent'; end if;
  if not (p_kind = any (d.open_wants)) then raise exception 'This driver is not looking to %', case p_kind when 'join' then 'join a firm' else 'rent a car' end; end if;
  if p_kind = 'rent' then
    if f.type <> 'rental' then raise exception 'Only rental firms offer cars to rent'; end if;
    if p_car is null or not exists (select 1 from public.cars where id = p_car and firm_id = my_firm and archived_at is null) then raise exception 'Choose one of your cars'; end if;
    if p_weekly is null or p_weekly <= 0 then raise exception 'Give the weekly price'; end if;
    if p_start is null or p_start < current_date then raise exception 'Give a start date from today'; end if;
  end if;
  if char_length(coalesce(p_note, '')) > 300 then raise exception 'The note is up to 300 characters'; end if;
  if exists (select 1 from public.recruit_offers where firm_id = my_firm and driver_id = d.id and status = 'open') then raise exception 'Your firm already has an open offer for this driver'; end if;
  if exists (select 1 from public.recruit_offers where firm_id = my_firm and driver_id = d.id and status = 'declined'
             and answered_at > now() - make_interval(days => (conf ->> 'declineWaitDays')::int)) then
    raise exception 'This driver declined your offer. You can offer again % days after', conf ->> 'declineWaitDays';
  end if;
  if (select count(*) from public.recruit_offers where firm_id = my_firm and status = 'open') >= (conf ->> 'maxOpenOffers')::int then
    raise exception 'Your firm has % open offers. Wait for answers or withdraw one', conf ->> 'maxOpenOffers';
  end if;
  insert into public.recruit_offers (firm_id, driver_id, kind, car_id, weekly_rwf, deposit_rwf, start_on, note, created_by, expires_at)
  values (my_firm, d.id, p_kind, case when p_kind = 'rent' then p_car end, case when p_kind = 'rent' then p_weekly end,
    case when p_kind = 'rent' then coalesce(p_deposit, 0) end, case when p_kind = 'rent' then p_start end,
    nullif(btrim(p_note), ''), app.admin_id(), now() + make_interval(days => (conf ->> 'offerDays')::int))
  returning * into o;
  perform app.notify(d.auth_user_id, 'recruit_offer', 'New offer from ' || f.name,
    case p_kind when 'join' then 'An offer to join ' || f.name || '.' else 'An offer to rent a car from ' || f.name || '.' end, 'recruit-' || o.id, null, '/driver');
  return o;
end $$;
revoke execute on function public.make_recruit_offer(text, text, text, integer, integer, date, text) from public, anon;

/** The driver answers an offer. Accept starts the move (needs approval and notice) and closes "Open to offers". */
create function public.answer_recruit_offer(p_offer text, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.recruit_offers; d public.drivers; conf jsonb := app.recruit_conf();
begin
  perform app.recruit_tick();
  select * into o from public.recruit_offers where id = p_offer for update;
  select * into d from public.drivers where id = app.driver_id() for update;
  if o.id is null or d.id is null or o.driver_id <> d.id then raise exception 'No such offer' using errcode = '42501'; end if;
  if o.status <> 'open' then raise exception 'This offer is no longer open'; end if;
  if not p_accept then
    update public.recruit_offers set status = 'declined', answered_at = now() where id = o.id;
  else
    perform app.require_recruiting();
    if exists (select 1 from public.driver_moves where driver_id = d.id and status in ('pending', 'approved')) then raise exception 'You already have a move in progress'; end if;
    update public.recruit_offers set status = 'accepted', answered_at = now() where id = o.id;
    insert into public.driver_moves (driver_id, offer_id, from_firm, to_firm, kind, notice_until)
    values (d.id, o.id, d.firm_id, o.firm_id, o.kind, now() + make_interval(days => (conf ->> 'noticeDays')::int));
    perform set_config('app.reason', 'Driver accepted an offer', true);
    update public.drivers set open_to_offers = false, open_since = null where id = d.id;
  end if;
  perform app.notify(a.auth_user_id, 'recruit_answer', case when p_accept then 'Offer accepted' else 'Offer declined' end,
    case when p_accept then d.name || ' accepted your offer. Approve the move in Recruit.' else 'A driver declined your offer.' end, 'recruit-answer-' || o.id, null, '/ops/recruit')
  from public.admins a where a.firm_id = o.firm_id and a.role = 'firm_admin' and a.active and a.auth_user_id is not null;
end $$;
revoke execute on function public.answer_recruit_offer(text, boolean) from public, anon;

/** A firm admin (own offers) or a platform admin (any, with a reason) withdraws an open offer. */
create function public.withdraw_recruit_offer(p_offer text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.recruit_offers; r text := app.need_reason(p_reason);
begin
  select * into o from public.recruit_offers where id = p_offer for update;
  if o.id is null or not (app.is_platform() or o.firm_id = app.admin_firm()) then raise exception 'No such offer' using errcode = '42501'; end if;
  if o.status <> 'open' then raise exception 'This offer is no longer open'; end if;
  update public.recruit_offers set status = 'withdrawn', answered_at = now(), withdraw_reason = r where id = o.id;
end $$;
revoke execute on function public.withdraw_recruit_offer(text, text) from public, anon;

/** The new firm's admin or a platform admin approves or refuses a move. Approval needs valid documents. */
create function public.decide_driver_move(p_move text, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.driver_moves;
begin
  select * into m from public.driver_moves where id = p_move for update;
  if m.id is null or not (app.is_platform() or m.to_firm = app.admin_firm()) then raise exception 'No such move' using errcode = '42501'; end if;
  if m.status <> 'pending' then raise exception 'This move is already decided'; end if;
  if p_approve then
    if exists (select 1 from public.documents doc where doc.driver_id = m.driver_id and app.document_blocks(doc)) then
      raise exception 'The driver''s documents must all be valid before the move is approved';
    end if;
    update public.driver_moves set status = 'approved', decided_by = app.admin_id(), decided_at = now() where id = m.id;
  else
    update public.driver_moves set status = 'refused', decided_by = app.admin_id(), decided_at = now(), refuse_reason = app.need_reason(p_reason) where id = m.id;
  end if;
  perform app.recruit_tick();
end $$;
revoke execute on function public.decide_driver_move(text, boolean, text) from public, anon;

/** Offers this firm sent and moves to or from it (platform admins: all). */
create function public.recruit_activity() returns jsonb language plpgsql security definer set search_path = '' as $$
declare my_firm text := app.admin_firm(); platform boolean := app.is_platform();
begin
  if not platform and my_firm is null then raise exception 'Only firm admins and platform admins' using errcode = '42501'; end if;
  perform app.recruit_tick();
  return jsonb_build_object(
    'offers', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', o.id, 'firmId', o.firm_id, 'firmName', f.name, 'driverId', o.driver_id,
        'driverName', case when platform or o.status = 'accepted' then d.name else split_part(btrim(d.name), ' ', 1) || case when btrim(d.name) like '% %' then ' ' || left(regexp_replace(btrim(d.name), '^.* ', ''), 1) || '.' else '' end end,
        'driverPhone', case when platform or o.status = 'accepted' then d.phone end, 'driverEmail', case when platform or o.status = 'accepted' then d.email end,
        'kind', o.kind, 'weeklyRwf', o.weekly_rwf, 'startOn', o.start_on, 'status', o.status, 'createdAt', o.created_at, 'expiresAt', o.expires_at, 'answeredAt', o.answered_at))
        order by o.created_at desc)
      from public.recruit_offers o join public.drivers d on d.id = o.driver_id join public.firms f on f.id = o.firm_id
      where platform or o.firm_id = my_firm), '[]'::jsonb),
    'moves', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'driverId', m.driver_id, 'driverName', d.name, 'fromFirm', ff.name, 'toFirm', tf.name,
        'fromFirmId', m.from_firm, 'toFirmId', m.to_firm, 'kind', m.kind, 'status', m.status, 'noticeUntil', m.notice_until, 'createdAt', m.created_at, 'doneAt', m.done_at) order by m.created_at desc)
      from public.driver_moves m join public.drivers d on d.id = m.driver_id join public.firms ff on ff.id = m.from_firm join public.firms tf on tf.id = m.to_firm
      where platform or m.from_firm = my_firm or m.to_firm = my_firm), '[]'::jsonb),
    'blockedUntil', (select recruit_blocked_until from public.firms where id = my_firm and recruit_blocked_until > now()),
    'settings', app.recruit_conf());
end $$;
revoke execute on function public.recruit_activity() from public, anon;

/** Platform admins change the weights and limits (checked like checkRecruitSettings, audited). */
create function public.set_recruit_settings(p_settings jsonb, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare w jsonb := p_settings -> 'weights'; total int;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  select sum(value::int) into total from jsonb_each_text(w) where key in ('rating', 'completion', 'acceptance', 'cancellations', 'experience', 'safety');
  if total is distinct from 100 or (select count(*) from jsonb_each_text(w)) <> 6 then raise exception 'The weights must add up to 100'; end if;
  if exists (select 1 from jsonb_each_text(w) where value::int < 0 or value::int > 100) then raise exception 'Each weight is a whole number from 0 to 100'; end if;
  if exists (select 1 from unnest(array['offerDays', 'declineWaitDays', 'noticeDays', 'coolOffDays']) k where (p_settings ->> k)::int not between 0 and 365) then
    raise exception 'Days are whole numbers from 0 to 365';
  end if;
  if (p_settings ->> 'minTrips')::int < 0 or (p_settings ->> 'minMonths')::int < 0 then raise exception 'The minimum record is whole numbers'; end if;
  if (p_settings ->> 'maxOpenOffers')::int not between 1 and 100 then raise exception 'Open offers per firm: 1 to 100'; end if;
  if (p_settings ->> 'declineCap')::int < 1 then raise exception 'Declines before a pause: 1 or more'; end if;
  if (p_settings ->> 'windowMonths')::int not between 1 and 24 then raise exception 'The record covers 1 to 24 months'; end if;
  update public.app_settings set value = jsonb_build_object('weights', w,
    'minTrips', (p_settings ->> 'minTrips')::int, 'minMonths', (p_settings ->> 'minMonths')::int, 'windowMonths', (p_settings ->> 'windowMonths')::int,
    'maxOpenOffers', (p_settings ->> 'maxOpenOffers')::int, 'offerDays', (p_settings ->> 'offerDays')::int, 'declineWaitDays', (p_settings ->> 'declineWaitDays')::int,
    'noticeDays', (p_settings ->> 'noticeDays')::int, 'coolOffDays', (p_settings ->> 'coolOffDays')::int, 'declineCap', (p_settings ->> 'declineCap')::int)
  where key = 'recruit';
end $$;
revoke execute on function public.set_recruit_settings(jsonb, text) from public, anon;

/** A platform admin confirms an incident against the driver (it then counts in the driver's record), with a reason. */
create function public.confirm_incident(p_incident text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  update public.incidents set confirmed_at = now(), confirmed_by = app.admin_id() where id = p_incident and confirmed_at is null;
  if not found then raise exception 'No such incident, or it is already confirmed'; end if;
end $$;
revoke execute on function public.confirm_incident(text, text) from public, anon;
