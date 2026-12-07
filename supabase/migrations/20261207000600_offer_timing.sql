-- Step 6 (approved 2026-12-07): offers last 160 seconds (an Ops setting) and run out on the server; each eligible driver
-- is tried once, nearest first, up to an Ops setting (default 5), then the Dispatch queue. Only drivers whose app was seen
-- in the last 2 minutes get automatic offers. An Ops switch (off by default, platform admins only, audited) sets unseen
-- drivers offline. Ops cancels tell the customer why. Busy areas show only requests this driver could be offered now.

-- ── Settings ──
insert into public.app_settings values
  ('offer_seconds', '160'),            -- seconds a driver has to answer an offer, 20 to 600
  ('auto_offer_max_tries', '5'),       -- drivers tried before the Dispatch queue, 1 to 20
  ('offline_when_unseen', 'false');    -- set drivers offline when their app was not seen for 2 minutes

create function app.offer_seconds() returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::integer from public.app_settings where key = 'offer_seconds'), 160)
$$;
create function app.auto_offer_max_tries() returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::integer from public.app_settings where key = 'auto_offer_max_tries'), 5)
$$;
/** 160 -> '2:40'. */
create function app.mmss(p_seconds integer) returns text language sql immutable set search_path = '' as $$
  select (greatest(p_seconds, 0) / 60)::text || ':' || lpad((greatest(p_seconds, 0) % 60)::text, 2, '0')
$$;
revoke execute on function app.offer_seconds(), app.auto_offer_max_tries() from public, anon, authenticated;

create or replace function public.set_setting(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if p_key = 'gps_road_factor' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 1 and 2) then
    raise exception 'The road factor must be between 1.0 and 2.0';
  end if;
  if p_key = 'events_keep_days' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 30 and 730 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Keep events between 30 and 730 days';
  end if;
  if p_key = 'offer_seconds' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 20 and 600 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Offer time is 20 to 600 seconds';
  end if;
  if p_key = 'auto_offer_max_tries' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 1 and 20 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Tries are 1 to 20';
  end if;
  if p_key = 'auto_offer_enabled' and jsonb_typeof(p_value) <> 'boolean' then raise exception 'Automatic offers are on or off'; end if;
  if p_key = 'offline_when_unseen' and jsonb_typeof(p_value) <> 'boolean' then raise exception 'This switch is on or off'; end if;
  -- Every change is written to the audit log by the trigger on app_settings (old and new value).
  update public.app_settings set value = p_value where key = p_key;
  if not found then raise exception 'Unknown setting'; end if;
end $$;

alter table public.trips drop constraint trips_auto_offer_tries_check;
alter table public.trips add constraint trips_auto_offer_tries_check check (auto_offer_tries between 0 and 20);

-- ── When a driver's app was last seen ──
-- Its own table, so the 30-second heartbeat does not touch drivers (no realtime refresh, no audit noise).
create table public.driver_seen (
  driver_id text primary key references public.drivers (id) on delete cascade,
  at timestamptz not null default now()
);
alter table public.driver_seen enable row level security;
revoke insert, update, delete on public.driver_seen from anon, authenticated;
create policy "seen: own, own firm's or platform" on public.driver_seen for select to authenticated using (
  driver_id = app.driver_id() or app.is_platform()
  or exists (select 1 from public.drivers d where d.id = driver_seen.driver_id and d.firm_id = app.admin_firm())
);

create function app.mark_seen(p_driver text) returns void language sql security definer set search_path = '' as $$
  insert into public.driver_seen (driver_id, at) values (p_driver, now()) on conflict (driver_id) do update set at = excluded.at
$$;
revoke execute on function app.mark_seen(text) from public, anon, authenticated;

/** The driver's app is open. The app sends this every 30 seconds. */
create function public.driver_heartbeat() returns void language plpgsql security definer set search_path = '' as $$
begin
  if app.driver_id() is null then raise exception 'Sign in first'; end if;
  perform app.mark_seen(app.driver_id());
end $$;

-- A GPS report also counts as seen.
create function app.seen_on_position() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.mark_seen(new.driver_id);
  return null;
end $$;
create trigger driver_positions_seen after insert or update on public.driver_positions for each row execute function app.seen_on_position();
create function app.seen_on_online() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.mark_seen(new.id);
  return null;
end $$;
-- Going online by tapping, or back online after a trip or an offer, counts as seen.
create trigger drivers_seen_online after update of status on public.drivers for each row when (new.status = 'online' and old.status <> 'online') execute function app.seen_on_online();
create function app.seen_recently(p_driver text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.driver_seen s where s.driver_id = p_driver and s.at > now() - interval '2 minutes')
$$;
revoke execute on function app.seen_on_position(), app.seen_on_online(), app.seen_recently(text) from public, anon, authenticated;

/**
 * Ops switch "Set drivers offline when not seen for 2 minutes" (off by default). Online drivers whose app was not seen
 * go offline; each one is written to the audit log. Drivers on a trip are never touched. Returns how many.
 */
create function app.offline_unseen_drivers() returns integer language plpgsql security definer set search_path = '' as $$
declare
  d record;
  n integer := 0;
begin
  if (select value from public.app_settings where key = 'offline_when_unseen') is distinct from 'true'::jsonb then return 0; end if;
  for d in update public.drivers dr set status = 'offline' where dr.status = 'online' and not app.seen_recently(dr.id) returning dr.id loop
    insert into public.audit_log (actor_name, actor_role, action, entity, entity_id, changes)
    values ('System', 'system', 'changed', 'drivers', d.id, jsonb_build_object('status', jsonb_build_object('from', 'online', 'to', 'offline'), 'reason', 'Not seen for 2 minutes'));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function app.offline_unseen_drivers() from public, anon, authenticated;

-- ── Offers: the time from the setting ──
create or replace function app.attach(p_trip text, p_driver text) returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  d public.drivers;
  c public.cars;
  f public.firms;
begin
  select * into t from public.trips where id = p_trip for update;
  select * into d from public.drivers where id = p_driver for update;
  if not found then raise exception 'Driver not found'; end if;
  if d.approval <> 'approved' then raise exception 'This driver is not approved'; end if;
  if d.status <> 'online' then raise exception 'This driver is not online'; end if;
  select * into c from public.cars where id = d.car_id for update;
  if not found then raise exception 'This driver has no car'; end if;
  if c.availability <> 'available' then raise exception 'This driver''s car is not available'; end if;
  select * into f from public.firms where id = d.firm_id;
  if f.status <> 'active' then raise exception 'This driver''s firm is not active'; end if;
  if t.type in ('hourly', 'daily') and d.firm_id <> t.firm_id then raise exception 'Hire trips must stay with the booked firm'; end if;
  -- The fare is fixed at booking; only the platform fee follows the new firm's rate.
  update public.trips set driver_id = d.id, car_id = c.id, assigned_at = now(),
    firm_id = f.id, platform_fee = case when firm_id <> f.id then public.platform_fee(fare, f.fee_percent) else platform_fee end
  where id = t.id;
  update public.drivers set status = 'on_trip' where id = d.id;
  update public.cars set availability = 'in_use' where id = c.id;
  -- Step 6: the offer lasts the Ops offer time (160 s by default). The 5-second job ends it on the server.
  insert into public.job_offers (trip_id, driver_id, expires_at) values (t.id, d.id, now() + make_interval(secs => app.offer_seconds()));
end $$;

create or replace function app.on_offer() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.notify((select auth_user_id from public.drivers where id = new.driver_id), 'offer_new', 'New trip offer',
    'You have ' || app.mmss(ceil(extract(epoch from new.expires_at - now()))::integer) || ' to accept.', 'offer:' || new.id, new.trip_id);
  return new;
end $$;

-- ── Choosing the driver: only drivers whose app was seen in the last 2 minutes ──
create or replace function app.auto_candidates(p_trip text) returns table (driver_id text, km numeric, favourite boolean, heading_home boolean)
language sql stable security definer set search_path = '' as $$
  with t as (select * from public.trips where id = p_trip),
  c as (
    select d.id, d.rating, app.driver_km_to_pickup(d.id, t) as km,
           exists (select 1 from public.favourite_drivers f where f.rider_id = t.rider_id and f.driver_id = d.id) as favourite,
           (p.heading_home_until > now()) is true as heading_home
    from t
    join public.drivers d on d.approval = 'approved' and d.status = 'online'
    join public.cars car on car.id = d.car_id and car.availability = 'available'
    join public.firms fm on fm.id = d.firm_id and fm.status = 'active' and fm.auto_offer
    left join public.driver_preferences p on p.driver_id = d.id
    where (t.type not in ('hourly', 'daily') or d.firm_id = t.firm_id)
      and (p.driver_id is null or t.type = any (p.ride_types))
      and (p.heading_home_until is null or p.heading_home_until <= now() or p.heading_home_zone = t.dropoff)
      and not exists (select 1 from public.job_offers o where o.trip_id = t.id and o.driver_id = d.id)
      and app.seen_recently(d.id)
  )
  select c.id, c.km, c.favourite, c.heading_home from c
  order by (c.favourite and c.km <= (select min(km) from c) + 2) desc, c.km, c.heading_home desc, c.rating desc, c.id
$$;

create or replace function app.auto_offer(p_trip text) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  best text;
  a public.admins;
  max_tries integer := app.auto_offer_max_tries();
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.status <> 'requested' or t.scheduled_for is not null or t.driver_id is not null or t.auto_offer_ended is not null then return false; end if;
  if (select value from public.app_settings where key = 'auto_offer_enabled') is distinct from 'true'::jsonb then return false; end if;
  if t.auto_offer_tries >= max_tries then
    update public.trips set auto_offer_ended = 'tries' where id = t.id;
    for a in select * from public.admins where role = 'platform_admin' and active loop
      perform app.notify(a.auth_user_id, 'request_waiting', 'Needs a driver', 'No driver took trip ' || t.id || ' after ' || max_tries || ' automatic offers. It is in the Dispatch queue.', 'trip:' || t.id || ':auto-ended', t.id);
    end loop;
    return false;
  end if;
  select c.driver_id into best from app.auto_candidates(t.id) c limit 1;
  if best is null then return false; end if;
  perform app.attach(t.id, best);
  update public.job_offers set auto = true where trip_id = t.id and driver_id = best and status = 'pending';
  update public.trips set auto_offer_tries = auto_offer_tries + 1 where id = t.id;
  perform app.move_trip(t.id, 'assigned');
  return true;
end $$;

-- The 5-second job: unseen drivers offline (only when Ops switched it on), offers that ran out go to the next driver,
-- and waiting trips go to drivers who came online since.
create or replace function app.run_auto_offers() returns void language plpgsql security definer set search_path = '' as $$
declare id text;
begin
  perform app.offline_unseen_drivers();
  perform public.expire_offers();
  for id in select t.id from public.trips t where t.status = 'requested' and t.scheduled_for is null and t.auto_offer_ended is null order by t.created_at loop
    perform app.auto_offer(id);
  end loop;
end $$;

/** When the open offer on a trip runs out: for the customer's countdown, and Ops. Nothing while no offer is open. */
create function public.offer_ends_at(p_trip text) returns timestamptz language sql stable security definer set search_path = '' as $$
  select o.expires_at from public.job_offers o join public.trips t on t.id = o.trip_id
  where o.trip_id = p_trip and o.status = 'pending' and o.expires_at > now()
    and (t.rider_id = app.rider_id() or app.is_platform() or t.firm_id = app.admin_firm())
  order by o.expires_at desc limit 1
$$;

-- ── Ops cancels: the customer is told why ──
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'offer_new', 'trip_cancelled_by_rider', 'trip_cancelled_by_ops', 'scheduled_reminder', 'document_expiring_30', 'document_expiring_7', 'document_approved', 'document_rejected',
  'account_approved', 'account_suspended', 'payment_confirmed',
  'driver_assigned', 'driver_arriving', 'driver_arrived', 'trip_started', 'receipt_ready',
  'invoice_sent', 'incident_opened', 'request_waiting', 'chat_message'));

-- Who cancelled and why are written before the status moves, so the notices can say it.
create or replace function public.cancel_trip(p_trip text, p_reason text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  who public.cancelled_by;
begin
  if nullif(trim(p_reason), '') is null then raise exception 'Choose a reason'; end if;
  select * into t from public.trips where id = p_trip;
  if not found then raise exception 'Trip not found'; end if;
  who := case
    when t.rider_id = app.rider_id() then 'rider'
    when t.driver_id is not null and t.driver_id = app.driver_id() then 'driver'
    when app.is_platform() or t.firm_id = app.admin_firm() then 'ops'
  end;
  if who is null then raise exception 'This is not your trip' using errcode = '42501'; end if;
  update public.trips set cancelled_by = who, cancel_reason = left(trim(p_reason), 200) where id = p_trip;
  t := app.move_trip(p_trip, case when who = 'driver' then 'cancelled_by_driver' else 'cancelled_by_rider' end::public.trip_status);
  update public.job_offers set status = 'expired' where trip_id = t.id and status = 'pending';
  perform app.release(t);
  select * into t from public.trips where id = p_trip;
  return t;
end $$;

-- From 20261207000100_customer_wording.sql, with the Ops-cancel notices added.
create or replace function app.on_trip_change() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rider_user uuid := (select auth_user_id from public.riders where id = new.rider_id);
  driver_user uuid := (select auth_user_id from public.drivers where id = new.driver_id);
  first_name text := (select split_part(name, ' ', 1) from public.drivers where id = new.driver_id);
  trip_pin text := (select pin from public.trip_pins where trip_id = new.id);
  points_rate integer;
begin
  if new.status is distinct from old.status then
    case new.status
      when 'driver_arriving' then
        perform app.notify(rider_user, 'driver_assigned', 'Driver on the way',
          coalesce(first_name, 'Your driver') || ' accepted your ride.' || coalesce(' Your trip PIN is ' || trip_pin || '.', ''),
          'trip:' || new.id || ':assigned', new.id);
      when 'driver_arrived' then
        perform app.notify(rider_user, 'driver_arrived', 'Your driver is here', coalesce(first_name, 'Your driver') || ' has arrived at the pickup.', 'trip:' || new.id || ':arrived', new.id);
      when 'in_progress' then
        perform app.notify(rider_user, 'trip_started', 'Trip started', 'Have a good ride.', 'trip:' || new.id || ':started', new.id);
      when 'completed' then
        perform app.notify(rider_user, 'receipt_ready', 'Receipt ready', 'Your receipt for trip ' || new.id || ' is ready.', 'trip:' || new.id || ':receipt', new.id);
        -- 11. Reward points: tracking only.
        points_rate := (select value::text::integer from public.app_settings where key = 'points_per_1000_rwf');
        if new.fare >= 1000 and points_rate > 0 then
          insert into public.reward_points (rider_id, trip_id, points, reason) values (new.rider_id, new.id, (new.fare / 1000) * points_rate, 'Completed trip')
          on conflict (trip_id) do nothing;
        end if;
      when 'cancelled_by_rider' then
        if new.cancelled_by = 'ops' then
          -- Step 6: Flyt Operations cancelled it. The customer is told why; the driver, if any, is told it was Ops.
          perform app.notify(rider_user, 'trip_cancelled_by_ops', 'Trip cancelled',
            trim('Flyt Operations cancelled trip ' || new.id || ': ' || coalesce(new.cancel_reason, '')), 'trip:' || new.id || ':cancelled', new.id);
          perform app.notify((select auth_user_id from public.drivers where id = old.driver_id), 'trip_cancelled_by_ops', 'Trip cancelled', 'Flyt Operations cancelled trip ' || new.id || '.', 'trip:' || new.id || ':cancelled', new.id);
        else
          perform app.notify((select auth_user_id from public.drivers where id = old.driver_id), 'trip_cancelled_by_rider', 'Trip cancelled', 'The customer cancelled trip ' || new.id || '.', 'trip:' || new.id || ':cancelled', new.id);
        end if;
      else null;
    end case;
    -- Trip ended: sharing links stop working.
    if new.status in ('completed', 'cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found') then
      update public.trip_shares set revoked_at = now() where trip_id = new.id and revoked_at is null;
    end if;
  end if;
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    perform app.notify(driver_user, 'payment_confirmed', 'Payment confirmed', 'Payment for trip ' || new.id || ' is confirmed.', 'trip:' || new.id || ':paid', new.id);
  end if;
  return new;
end $$;

-- ── Busy areas: only requests this driver could be offered now; the rest say why ──
drop function public.busy_areas();
create function public.busy_areas() returns table (zone text, waiting integer, not_for_you integer, reason text)
language sql stable security definer set search_path = '' as $$
  with me as (
    select d.id, d.firm_id, coalesce(fm.auto_offer, false) as firm_auto, p.ride_types, p.heading_home_zone, p.heading_home_until
    from public.drivers d
    left join public.firms fm on fm.id = d.firm_id
    left join public.driver_preferences p on p.driver_id = d.id
    where d.id = app.driver_id()
  ),
  w as (
    select t.pickup, case
      when me.id is null then null
      when t.status <> 'requested' or t.scheduled_for is not null or t.auto_offer_ended is not null
        or (select value from public.app_settings where key = 'auto_offer_enabled') is distinct from 'true'::jsonb then 'dispatch_only'
      when not me.firm_auto then 'firm_off'
      when t.type in ('hourly', 'daily') and t.firm_id is distinct from me.firm_id then 'hire_firm'
      when me.ride_types is not null and not (t.type = any (me.ride_types)) then 'ride_type'
      when me.heading_home_zone is not null and me.heading_home_until > now() and me.heading_home_zone is distinct from t.dropoff then 'heading_home'
      when exists (select 1 from public.job_offers o where o.trip_id = t.id and o.driver_id = me.id) then 'already_offered'
    end as reason
    from public.trips t
    left join me on true
    where (t.status = 'requested' or (t.status = 'scheduled' and t.scheduled_for < now() + interval '1 hour'))
      and (app.driver_id() is not null or app.is_platform() or app.admin_firm() is not null)
  ),
  z as (
    select pickup, (count(*) filter (where reason is null))::integer as waiting, (count(*) filter (where reason is not null))::integer as other
    from w group by pickup
  ),
  r as (
    select distinct on (pickup) pickup, reason from (select pickup, reason, count(*) as n from w where reason is not null group by pickup, reason) x
    order by pickup, n desc, reason
  )
  select z.pickup, z.waiting, z.other, r.reason from z left join r on r.pickup = z.pickup
  order by z.waiting desc, z.other desc, z.pickup
$$;
