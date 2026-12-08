-- Step 7: the driver can pause and resume a trip in progress (the customer's stops). The fare never changes.
-- Every pause and resume is in the events log; Ops is alerted once a pause passes 15 minutes.
-- The sharing page also gets the driver's live position, so the shared map moves like the customer's.

alter table public.trips
  add column paused_at timestamptz,
  add column paused_seconds integer not null default 0 check (paused_seconds >= 0),
  add constraint trips_paused_only_in_progress check (paused_at is null or status = 'in_progress');

alter table public.events drop constraint events_kind_check;
alter table public.events add constraint events_kind_check check (kind in (
  'trip_status', 'offer_expired', 'incident_reported', 'document_reviewed', 'driver_approval', 'trip_paused', 'trip_resumed'));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'offer_new', 'trip_cancelled_by_rider', 'trip_cancelled_by_ops', 'scheduled_reminder', 'document_expiring_30', 'document_expiring_7', 'document_approved', 'document_rejected',
  'account_approved', 'account_suspended', 'payment_confirmed',
  'driver_assigned', 'driver_arriving', 'driver_arrived', 'trip_started', 'receipt_ready',
  'invoice_sent', 'incident_opened', 'request_waiting', 'chat_message', 'trip_paused_long'));

insert into public.app_settings (key, value) values ('pause_alert_minutes', '15') on conflict (key) do nothing;

/** Pause: only the trip's own driver, only while the trip is in progress and not already paused. */
create function public.pause_trip(p_trip text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_trip_driver(p_trip);
  select * into t from public.trips where id = p_trip for update;
  if t.status <> 'in_progress' then raise exception 'Only a trip in progress can be paused'; end if;
  if t.paused_at is not null then raise exception 'This trip is already paused'; end if;
  update public.trips set paused_at = now(), updated_at = now() where id = p_trip returning * into t;
  perform app.log_event('trip_paused', t.id, t.firm_id, t.driver_id, t.rider_id, jsonb_build_object('pausedSeconds', t.paused_seconds));
  return t;
end $$;

/** Resume: adds the paused time to the trip's total. */
create function public.resume_trip(p_trip text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  seconds integer;
begin
  perform app.require_trip_driver(p_trip);
  select * into t from public.trips where id = p_trip for update;
  if t.paused_at is null then raise exception 'This trip is not paused'; end if;
  seconds := greatest(0, floor(extract(epoch from now() - t.paused_at)))::integer;
  update public.trips set paused_at = null, paused_seconds = paused_seconds + seconds, updated_at = now() where id = p_trip returning * into t;
  perform app.log_event('trip_resumed', t.id, t.firm_id, t.driver_id, t.rider_id, jsonb_build_object('seconds', seconds, 'pausedSeconds', t.paused_seconds));
  return t;
end $$;

revoke execute on function public.pause_trip(text), public.resume_trip(text) from public, anon;
grant execute on function public.pause_trip(text), public.resume_trip(text) to authenticated;

/** A trip that ends (or is cancelled) while paused: the pause ends with it and its time is counted. */
create function app.end_pause_on_leave() returns trigger language plpgsql set search_path = '' as $$
declare seconds integer;
begin
  if old.paused_at is not null and new.status <> 'in_progress' then
    seconds := greatest(0, floor(extract(epoch from now() - old.paused_at)))::integer;
    new.paused_seconds := old.paused_seconds + seconds;
    new.paused_at := null;
    perform app.log_event('trip_resumed', new.id, new.firm_id, new.driver_id, new.rider_id, jsonb_build_object('seconds', seconds, 'pausedSeconds', new.paused_seconds, 'endedWith', new.status::text));
  end if;
  return new;
end $$;
create trigger trips_end_pause before update of status on public.trips for each row execute function app.end_pause_on_leave();
revoke execute on function app.end_pause_on_leave() from public, anon, authenticated;

/** Every minute: a pause over the Ops setting (15 minutes) alerts platform admins and the trip's firm admins, once per pause. */
create function app.alert_long_pauses() returns void language plpgsql security definer set search_path = '' as $$
declare
  minutes integer := coalesce((select value::text::integer from public.app_settings where key = 'pause_alert_minutes'), 15);
  t public.trips;
  a public.admins;
begin
  for t in select * from public.trips where status = 'in_progress' and paused_at is not null and paused_at < now() - minutes * interval '1 minute' loop
    for a in select * from public.admins where active and (role = 'platform_admin' or (role = 'firm_admin' and firm_id = t.firm_id)) loop
      perform app.notify(a.auth_user_id, 'trip_paused_long', 'Trip paused long',
        'Trip ' || t.id || ' has been paused for over ' || minutes || ' minutes.', 'trip:' || t.id || ':paused:' || extract(epoch from t.paused_at)::bigint, t.id);
    end loop;
  end loop;
end $$;
revoke execute on function app.alert_long_pauses() from public, anon, authenticated;
select cron.schedule('flyt-pause-alerts', '* * * * *', 'select app.alert_long_pauses()');

-- The sharing page: the paused state, and the driver's position while it is fresh (2 minutes), for the live map.
create or replace function public.shared_trip(p_token text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.trips;
  d public.drivers;
  c public.cars;
  p public.driver_positions;
begin
  select tr.* into t from public.trip_shares s join public.trips tr on tr.id = s.trip_id
  where s.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') and s.revoked_at is null;
  if not found or t.status in ('completed', 'cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found') then return null; end if;
  select * into d from public.drivers where id = t.driver_id;
  select * into c from public.cars where id = t.car_id;
  select * into p from public.driver_positions where driver_id = t.driver_id and at > now() - interval '2 minutes'
    and t.status in ('driver_arriving', 'driver_arrived', 'in_progress');
  return jsonb_build_object('status', t.status, 'type', t.type, 'pickup', t.pickup, 'dropoff', t.dropoff,
    'pickupAt', case when t.pickup_lat is null then null else jsonb_build_object('lat', t.pickup_lat, 'lng', t.pickup_lng, 'address', t.pickup_address) end,
    'dropoffAt', case when t.dropoff_lat is null then null else jsonb_build_object('lat', t.dropoff_lat, 'lng', t.dropoff_lng, 'address', t.dropoff_address) end,
    'acceptedAt', t.accepted_at, 'arrivedAt', t.arrived_at,
    'startedAt', t.started_at, 'pickupEtaMinutes', t.pickup_eta_minutes, 'driverFirstName', split_part(d.name, ' ', 1),
    'pausedAt', t.paused_at, 'pausedSeconds', t.paused_seconds,
    'position', case when p.driver_id is null then null else jsonb_build_object('lat', p.lat, 'lng', p.lng, 'speedMps', p.speed_mps, 'at', p.at) end,
    'car', case when c.id is null then null else jsonb_build_object('plate', c.plate, 'make', c.make, 'model', c.model, 'colour', c.colour) end);
end $$;
revoke execute on function public.shared_trip(text) from public;
grant execute on function public.shared_trip(text) to anon, authenticated;
