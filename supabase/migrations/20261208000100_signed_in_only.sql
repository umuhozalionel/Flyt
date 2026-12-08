-- Step 6b: every app needs a signed-in person, and so does the database.
-- Before this, Postgres let anyone (the "anon" role, no sign-in) run most public functions: by default every new
-- function can be run by PUBLIC, and Supabase also grants new functions to anon. Many refused inside (no rider,
-- driver or admin found), but some answered: free cars, firms and prices for the map-first booking, busy areas,
-- pickup times, the offer timer job. From now on only three stay open to signed-out callers:
--   shared_trip      the live trip-share link (/share), checked against its token
--   signup_firms     the firm list on the driver sign-up page
--   log_auth_event   sign-in history for a failed sign-in (no session yet)
-- Signed-in people keep exactly the functions they could run before (granted to "authenticated" by name).

do $$
declare
  f record;
begin
  for f in
    select p.oid, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as args,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') as for_users
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app') and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') -- not from an extension
  loop
    if f.for_users then
      execute format('grant execute on function %I.%I(%s) to authenticated', f.nspname, f.proname, f.args);
    end if;
    execute format('revoke execute on function %I.%I(%s) from public, anon', f.nspname, f.proname, f.args);
  end loop;
end $$;

grant execute on function public.shared_trip(text), public.signup_firms(), public.log_auth_event(text, text, text, text) to anon;

-- Reference tables were readable without signing in (map first). Signed-in people still read them.
revoke select on public.places, public.place_distances, public.pricing_plans, public.airport_zones from anon;

-- New functions: Supabase's own grant to anon is removed for functions made later. Postgres still lets PUBLIC run
-- a new function, so every later migration revokes it ("revoke execute ... from public, anon") and
-- supabase/tests/signed_in_only_test.sql fails if any function other than the three above is open to anon.
alter default privileges for role postgres in schema public revoke execute on functions from anon;
