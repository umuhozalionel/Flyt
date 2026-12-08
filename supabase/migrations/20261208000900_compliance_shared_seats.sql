-- Step 20 fix (2026-12-08, Lionel): public shared rides are seat sales on a fixed route, not a platform licence.
-- New RURA question, and public shared rides wait for it instead (switched off, since it starts "Not asked").
update public.compliance_items set sort = sort + 1 where sort >= 8;
insert into public.compliance_items (id, authority, question, sort)
values ('rura-shared-seats', 'RURA', 'May an app sell individual seats on shared routes, and under which licence?', 8);
update public.feature_switches set item_id = 'rura-shared-seats', enabled = false, changed_at = now() where feature = 'publicSharedRides';
