-- Phase 9b: audit log. Who changed what and when, for every money, pricing, role, approval and suspension change.
-- Rows are written by triggers in Postgres, so no screen can skip them, and nobody can edit or delete them.

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_auth_id uuid,
  actor_name text not null,
  actor_role text not null,
  action text not null check (action in ('added', 'changed', 'removed')),
  entity text not null,
  entity_id text not null,
  changes jsonb not null
);
create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);

alter table public.audit_log enable row level security;
revoke all on public.audit_log from public, anon, authenticated;
grant select on public.audit_log to authenticated;
create policy "audit log: platform admins" on public.audit_log for select to authenticated using (app.is_platform());

-- Nobody edits history: not the app, not an admin, not the database owner by mistake.
create function app.audit_is_read_only() returns trigger language plpgsql as $$
begin
  raise exception 'The audit log cannot be changed' using errcode = '42501';
end $$;
create trigger audit_log_no_update before update or delete on public.audit_log for each row execute function app.audit_is_read_only();
create trigger audit_log_no_truncate before truncate on public.audit_log for each statement execute function app.audit_is_read_only();

/** Who is making the change: a team member, a driver, a rider, or the system (scheduled jobs, migrations). */
create function app.actor() returns table (auth_id uuid, name text, role text) language sql stable security definer set search_path = '' as $$
  select auth.uid(),
    coalesce(
      (select a.name from public.admins a where a.auth_user_id = auth.uid() order by case a.role when 'platform_admin' then 0 when 'firm_admin' then 1 else 2 end limit 1),
      (select d.name from public.drivers d where d.auth_user_id = auth.uid()),
      (select r.name from public.riders r where r.auth_user_id = auth.uid()),
      'System'),
    coalesce(
      (select a.role::text from public.admins a where a.auth_user_id = auth.uid() order by case a.role when 'platform_admin' then 0 when 'firm_admin' then 1 else 2 end limit 1),
      case when exists (select 1 from public.drivers d where d.auth_user_id = auth.uid()) then 'driver'
           when exists (select 1 from public.riders r where r.auth_user_id = auth.uid()) then 'rider'
           else 'system' end)
$$;

/**
 * Generic audit trigger. TG_ARGV[0]: the key column. TG_ARGV[1] (optional): comma-separated columns to watch;
 * an update that touches none of them is not logged. Secrets are never copied into the log.
 */
create function app.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  key_col text := TG_ARGV[0];
  watch text[] := case when TG_NARGS > 1 then string_to_array(TG_ARGV[1], ',') else null end;
  old_row jsonb := case when TG_OP <> 'INSERT' then to_jsonb(old) else null end;
  new_row jsonb := case when TG_OP <> 'DELETE' then to_jsonb(new) else null end;
  diff jsonb := '{}';
  col text;
  who record;
begin
  -- Never log secrets or noise.
  old_row := old_row - 'secret' - 'phone_key' - 'auth_user_id';
  new_row := new_row - 'secret' - 'phone_key' - 'auth_user_id';
  if TG_OP = 'UPDATE' then
    for col in select jsonb_object_keys(new_row) loop
      if (watch is null or col = any (watch)) and (old_row -> col) is distinct from (new_row -> col) then
        diff := diff || jsonb_build_object(col, jsonb_build_object('from', old_row -> col, 'to', new_row -> col));
      end if;
    end loop;
    if diff = '{}' then return null; end if;
  elsif TG_OP = 'INSERT' then
    diff := case when watch is null then new_row else (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(new_row) e(k, v) where k = any (watch) or k = key_col) end;
  else
    diff := case when watch is null then old_row else (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(old_row) e(k, v) where k = any (watch) or k = key_col) end;
  end if;
  select * into who from app.actor();
  insert into public.audit_log (actor_auth_id, actor_name, actor_role, action, entity, entity_id, changes)
  values (who.auth_id, who.name, who.role,
    case TG_OP when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'removed' end,
    TG_TABLE_NAME, coalesce(new_row ->> key_col, old_row ->> key_col, '?'), diff);
  return null;
end $$;

-- What is logged. Driver online/offline and car availability change all day and are not logged; trips are logged
-- only when money or payment changes (fare corrections, payment confirmed).
create trigger audit after insert or update or delete on public.pricing_plans for each row execute function app.audit('name');
create trigger audit after insert or update or delete on public.airport_zones for each row execute function app.audit('place_id');
create trigger audit after insert or update or delete on public.firms for each row execute function app.audit('id');
create trigger audit after insert or update or delete on public.drivers for each row
  execute function app.audit('id', 'name,phone,firm_id,approval,suspend_after_trip,zone,car_id,tip_momo_number');
create trigger audit after insert or update or delete on public.cars for each row
  execute function app.audit('id', 'firm_id,plate,make,model,colour,year,seats,power,zone');
create trigger audit after insert or update or delete on public.documents for each row
  execute function app.audit('id', 'driver_id,car_id,type,expiry_date,review,reject_reason');
create trigger audit after insert or update or delete on public.admins for each row execute function app.audit('id');
create trigger audit after insert or update or delete on public.companies for each row execute function app.audit('id');
create trigger audit after insert or update or delete on public.commute_routes for each row execute function app.audit('id');
create trigger audit after insert or update or delete on public.places for each row execute function app.audit('id');
create trigger audit after insert or update or delete on public.place_distances for each row execute function app.audit('from_place');
create trigger audit after insert or update or delete on public.fee_invoices for each row execute function app.audit('id');
create trigger audit after insert or update or delete on public.company_invoices for each row execute function app.audit('id');
create trigger audit after insert or update or delete on public.app_settings for each row execute function app.audit('key');
create trigger audit after insert or update or delete on public.bonus_targets for each row execute function app.audit('id');
create trigger audit after update on public.trips for each row
  execute function app.audit('id', 'fare,platform_fee,payment_status,payment_method,corrections');

-- Airport zones: change only what changed (the old version replaced every row, which would flood the log).
create or replace function public.update_airport_zones(p_zones jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare z jsonb;
begin
  perform app.require_platform();
  for z in select * from jsonb_array_elements(p_zones) loop
    if z ? 'price' and z->>'price' is not null and ((z->>'price')::numeric <= 0 or (z->>'price')::numeric <> floor((z->>'price')::numeric)) then
      raise exception 'Zone prices must be whole Rwf amounts';
    end if;
  end loop;
  delete from public.airport_zones where place_id not in (select z->>'placeId' from jsonb_array_elements(p_zones) z);
  insert into public.airport_zones (place_id, price) select z->>'placeId', (z->>'price')::integer from jsonb_array_elements(p_zones) z
  on conflict (place_id) do update set price = excluded.price where airport_zones.price is distinct from excluded.price;
end $$;

revoke execute on function app.actor(), app.audit(), app.audit_is_read_only() from public, anon, authenticated;
