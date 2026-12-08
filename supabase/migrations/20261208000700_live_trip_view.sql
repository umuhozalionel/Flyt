-- Step 19 (2026-12-08): the share link shows the same live trip view as the customer. The last GPS position is kept for
-- up to 10 minutes (the page says "Estimated position" once it is older than 30 seconds), and the trip's km so the
-- page can estimate where the car is when there is no position at all.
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
  select * into p from public.driver_positions where driver_id = t.driver_id and at > now() - interval '10 minutes'
    and t.status in ('driver_arriving', 'driver_arrived', 'in_progress');
  return jsonb_build_object('status', t.status, 'type', t.type, 'pickup', t.pickup, 'dropoff', t.dropoff,
    'pickupAt', case when t.pickup_lat is null then null else jsonb_build_object('lat', t.pickup_lat, 'lng', t.pickup_lng, 'address', t.pickup_address) end,
    'dropoffAt', case when t.dropoff_lat is null then null else jsonb_build_object('lat', t.dropoff_lat, 'lng', t.dropoff_lng, 'address', t.dropoff_address) end,
    'acceptedAt', t.accepted_at, 'arrivedAt', t.arrived_at,
    'startedAt', t.started_at, 'pickupEtaMinutes', t.pickup_eta_minutes, 'driverFirstName', split_part(d.name, ' ', 1),
    'distanceKm', t.distance_km,
    'pausedAt', t.paused_at, 'pausedSeconds', t.paused_seconds,
    'position', case when p.driver_id is null then null else jsonb_build_object('lat', p.lat, 'lng', p.lng, 'speedMps', p.speed_mps, 'at', p.at) end,
    'car', case when c.id is null then null else jsonb_build_object('plate', c.plate, 'make', c.make, 'model', c.model, 'colour', c.colour) end);
end $$;
revoke execute on function public.shared_trip(text) from public;
grant execute on function public.shared_trip(text) to anon, authenticated;
