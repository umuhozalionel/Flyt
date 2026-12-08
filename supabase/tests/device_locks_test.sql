-- Step 18: wrong passwords lock one device only; changing device ids doesn't give endless tries; failures stay logged.
-- Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(16);

create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end $$;
create function pg_temp.as_runner() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
/** Five wrong passwords for a login from one device. */
create function pg_temp.five_wrong(login text, device text) returns boolean language plpgsql as $$
declare i integer;
begin
  for i in 1..5 loop
    if sign_in_check(login, 'wrong password', 'customer', null, device) is not null then return false; end if;
  end loop;
  return true;
end $$;
grant execute on function pg_temp.five_wrong(text, text) to anon;

-- ── One device locked, the others not ──
select pg_temp.as_anon();
select ok(pg_temp.five_wrong('0788 410 301', 'someone-elses-laptop'), '5 wrong passwords from someone else''s laptop');
select throws_ok($$select sign_in_check('0788 410 301', 'flyt-dev-only', 'customer', null, 'someone-elses-laptop')$$, 'P0429', 'Too many tries. Wait 15 minutes and try again', 'that laptop waits 15 minutes');
select is(sign_in_check('0788 410 301', 'flyt-dev-only', 'customer', null, 'their-own-phone'), 'rider-1@flyt.test', 'the person still signs in on their own phone');
select is(sign_in_check('rider-1@flyt.test', 'flyt-dev-only', 'customer', null, 'a-new-tablet'), 'rider-1@flyt.test', 'and on a new device');
select pg_temp.as_runner();
select is((select count(*)::int from sign_in_history where email = '+250788410301' and event = 'failed_sign_in' and at >= now()), 5, 'all 5 failures are in the sign-in history');
select is((select count(*)::int from sign_in_history where email = '+250788410301' and event = 'sign_in_locked' and at >= now()), 1, 'and the lock');
select ok(exists (select 1 from app.known_devices where login = '+250788410301' and device = 'their-own-phone'), 'their phone is now a known device');

-- ── Changing device ids: after 20 wrong tries, new devices wait; known devices never do ──
select pg_temp.as_anon();
select ok(pg_temp.five_wrong('rider-2@flyt.test', 'guess-1') and pg_temp.five_wrong('rider-2@flyt.test', 'guess-2')
  and pg_temp.five_wrong('rider-2@flyt.test', 'guess-3'), '15 wrong tries from 3 devices');
select is(sign_in_check('rider-2@flyt.test', 'flyt-dev-only', 'customer', null, 'their-laptop'), 'rider-2@flyt.test', 'before 20, a new device still gets in (and is now known)');
select ok(pg_temp.five_wrong('rider-2@flyt.test', 'guess-4'), '5 more from a 4th device: 20 in all');
select throws_ok($$select sign_in_check('rider-2@flyt.test', 'flyt-dev-only', 'customer', null, 'guess-5')$$, 'P0429', null, 'a new device now waits, even with the right password');
select throws_ok($$select sign_in_check('rider-2@flyt.test', 'flyt-dev-only', 'customer')$$, 'P0429', null, 'so does an app that sends no device id');
select is(sign_in_check('rider-2@flyt.test', 'flyt-dev-only', 'customer', null, 'their-laptop'), 'rider-2@flyt.test', 'a known device is never held up');

-- ── Codes follow the same rule ──
select pg_temp.as_runner();
set local role service_role;
select is(note_code_attempt('0788 410 302', 'failed_sign_in', 'customer', null, 'their-laptop'), 0, 'a wrong code counts on that device');
select is(login_email_for('rider-2@flyt.test', 'guess-6'), null, 'a held-up new device gets no code');
select is(login_email_for('rider-2@flyt.test', 'their-laptop'), 'rider-2@flyt.test', 'a known device does');
reset role;

select * from finish();
rollback;
