-- Step 3b, part 1: new enum values (kept in their own migration: Postgres needs them committed before they are used).
--  flyt_direct      Flyt Ltd's own firm record. Sole drivers (own or permitted car) work under it, behind the
--                   privateOwnerCars flag, until Flyt Ltd has its RURA licence.
--  owner_permission The car owner's written permission, needed for a sole driver who does not own the car.
alter type public.firm_type add value if not exists 'flyt_direct';
alter type public.document_type add value if not exists 'owner_permission';
