-- Phase 13: AI-ready foundations (approved 2026-11-20). No AI calls: this only records what happens, in a form an AI
-- feature could later learn from, and gives an anonymised export. Nothing here leaves the database by itself.
--
-- events: one row per thing that happened (a trip changing status, an offer expiring, an incident, a document review,
-- a driver approval change). No names, phone numbers, free text or GPS. Written only by triggers, read by platform
-- admins (all) and firm admins (their firm). Kept for events_keep_days (an Ops setting, 365 by default), then deleted.

create table public.events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('trip_status', 'offer_expired', 'incident_reported', 'document_reviewed', 'driver_approval')),
  trip_id text,
  firm_id text,
  driver_id text,
  rider_id text,
  data jsonb not null default '{}'
);
create index events_at_idx on public.events (at desc);
create index events_kind_idx on public.events (kind, at desc);

alter table public.events enable row level security;
revoke all on public.events from public, anon, authenticated;
grant select on public.events to authenticated;
create policy "events: platform, or the firm's own" on public.events for select to authenticated using (
  app.is_platform() or (app.admin_firm() is not null and firm_id = app.admin_firm())
);

/** Adds one event. Only triggers call it; nobody can write events directly. */
create function app.log_event(p_kind text, p_trip text, p_firm text, p_driver text, p_rider text, p_data jsonb) returns void language sql security definer set search_path = '' as $$
  insert into public.events (kind, trip_id, firm_id, driver_id, rider_id, data) values (p_kind, p_trip, p_firm, p_driver, p_rider, coalesce(p_data, '{}'))
$$;

create function app.event_trip() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if TG_OP = 'INSERT' or new.status is distinct from old.status then
    perform app.log_event('trip_status', new.id, new.firm_id, new.driver_id, new.rider_id, jsonb_build_object(
      'status', new.status, 'from', case when TG_OP = 'UPDATE' then old.status::text end, 'type', new.type,
      'pickup', new.pickup, 'dropoff', new.dropoff, 'km', new.distance_km, 'fare', new.fare,
      'company', new.company_id is not null, 'scheduled', new.scheduled_for is not null));
  end if;
  return null;
end $$;
create trigger events_trip after insert or update of status on public.trips for each row execute function app.event_trip();

create function app.event_offer() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'expired' and old.status = 'pending' then
    perform app.log_event('offer_expired', new.trip_id, (select firm_id from public.trips where id = new.trip_id), new.driver_id, null, '{}');
  end if;
  return null;
end $$;
create trigger events_offer after update of status on public.job_offers for each row execute function app.event_offer();

create function app.event_incident() returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  select * into t from public.trips where id = new.trip_id;
  -- The description is free text and may hold names: it is not copied.
  perform app.log_event('incident_reported', new.trip_id, t.firm_id, t.driver_id, t.rider_id, jsonb_build_object('type', new.type));
  return null;
end $$;
create trigger events_incident after insert on public.incidents for each row execute function app.event_incident();

create function app.event_document() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- A review decision: pending_review becomes on_file (approved) or rejected.
  if old.review = 'pending_review' and new.review in ('on_file', 'rejected') then
    perform app.log_event('document_reviewed', null,
      coalesce((select firm_id from public.drivers where id = new.driver_id), (select firm_id from public.cars where id = new.car_id)),
      new.driver_id, null, jsonb_build_object('document', new.type, 'review', case when new.review = 'on_file' then 'approved' else 'rejected' end, 'owner', case when new.car_id is null then 'driver' else 'car' end));
  end if;
  return null;
end $$;
create trigger events_document after update of review on public.documents for each row execute function app.event_document();

create function app.event_driver() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.approval is distinct from old.approval then
    perform app.log_event('driver_approval', null, new.firm_id, new.id, null, jsonb_build_object('approval', new.approval, 'from', old.approval));
  end if;
  return null;
end $$;
create trigger events_driver after update of approval on public.drivers for each row execute function app.event_driver();

-- ── Retention: an Ops setting, 30 to 730 days ──
insert into public.app_settings values ('events_keep_days', '365');

create function app.delete_old_events() returns void language sql security definer set search_path = '' as $$
  delete from public.events
  where at < now() - make_interval(days => coalesce((select (value #>> '{}')::integer from public.app_settings where key = 'events_keep_days'), 365))
$$;
select cron.schedule('flyt-events-cleanup', '30 1 * * *', 'select app.delete_old_events()');

create or replace function public.set_setting(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if p_key = 'gps_road_factor' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 1 and 2) then
    raise exception 'The road factor must be between 1.0 and 2.0';
  end if;
  if p_key = 'events_keep_days' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 30 and 730 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Keep events between 30 and 730 days';
  end if;
  update public.app_settings set value = p_value where key = p_key;
  if not found then raise exception 'Unknown setting'; end if;
end $$;

-- ── Anonymised export ──
-- People are replaced by codes (a keyed hash), the same person getting the same code within this database, so patterns
-- survive but nobody can be named. The key lives in a table no app role can read. Times are rounded to the minute.
create table app.export_key (id boolean primary key default true check (id), key bytea not null default extensions.gen_random_bytes(32));
insert into app.export_key default values;
revoke all on app.export_key from public, anon, authenticated;

create function app.pseudonym(p_kind text, p_id text) returns text language sql stable security definer set search_path = '' as $$
  select case when p_id is null then null else p_kind || '-' || substr(encode(extensions.hmac(convert_to(p_id, 'UTF8'), (select key from app.export_key), 'sha256'), 'hex'), 1, 12) end
$$;
revoke execute on function app.pseudonym(text, text) from public, anon, authenticated;

/** Platform admins only. Events between two Kigali days (inclusive), with people as codes. At most 50,000 rows. */
create function public.events_export(p_from date, p_to date) returns table (at timestamptz, kind text, trip text, firm text, driver text, rider text, data jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Pick a start and an end day'; end if;
  return query
    select date_trunc('minute', e.at), e.kind, app.pseudonym('trip', e.trip_id), e.firm_id, app.pseudonym('driver', e.driver_id), app.pseudonym('rider', e.rider_id), e.data
    from public.events e
    where e.at >= (p_from::timestamp at time zone 'Africa/Kigali') and e.at < ((p_to + 1)::timestamp at time zone 'Africa/Kigali')
    order by e.at
    limit 50000;
end $$;
grant execute on function public.events_export(date, date) to authenticated;
