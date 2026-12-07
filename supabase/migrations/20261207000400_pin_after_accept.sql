-- Step 5 (approved 2026-12-07): the customer reads the trip PIN only from the moment a driver accepts until the trip starts.
-- Hidden while searching, while an offer waits for an answer, while finding another driver, and on a scheduled ride not yet accepted.
-- Nothing else changes: one PIN per trip, made at booking, never re-made; the "driver on the way" notice still carries it
-- (that trigger reads trip_pins as the table owner, so this policy does not touch it).
drop policy "pin: rider of the trip" on public.trip_pins;
create policy "pin: rider of the trip" on public.trip_pins for select to authenticated using (
  app.is_platform() or exists (
    select 1 from public.trips t
    where t.id = trip_pins.trip_id and t.rider_id = app.rider_id() and t.status in ('driver_arriving', 'driver_arrived')
  )
);
