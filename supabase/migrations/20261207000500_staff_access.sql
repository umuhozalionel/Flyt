-- Staff sign-in fix (approved 2026-12-07): platform admins can open a company's dashboard read-only from Ops > Companies.
-- Every such view goes into the audit log as action 'viewed'. Nothing else about the log changes: still written only
-- in Postgres, still read-only, still visible to platform admins only.
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in ('added', 'changed', 'removed', 'viewed'));

/** A platform admin opened this company's dashboard read-only. Platform admins only (with the authenticator step). */
create function public.log_company_view(p_company text) returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.companies;
  who record;
begin
  perform app.require_platform();
  select * into c from public.companies where id = p_company;
  if not found then raise exception 'Company not found'; end if;
  select * into who from app.actor();
  insert into public.audit_log (actor_auth_id, actor_name, actor_role, action, entity, entity_id, changes)
  values (who.auth_id, who.name, who.role, 'viewed', 'companies', c.id, jsonb_build_object('name', c.name, 'readOnly', true));
end $$;
revoke execute on function public.log_company_view(text) from public, anon;
grant execute on function public.log_company_view(text) to authenticated;
