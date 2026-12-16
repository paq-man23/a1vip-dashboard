begin;
select set_config('a1.drafts.owner',gen_random_uuid()::text,true),set_config('a1.drafts.other',gen_random_uuid()::text,true),set_config('a1.drafts.id',gen_random_uuid()::text,true);
insert into auth.users(id,email) select current_setting('a1.drafts.'||k)::uuid,'draft-'||k||'-fixture@example.invalid' from unnest(array['owner','other']) k;
insert into public.a1_staff(user_id,is_admin) select current_setting('a1.drafts.'||k)::uuid,true from unnest(array['owner','other']) k;
select set_config('request.jwt.claim.sub',current_setting('a1.drafts.owner'),true);
set local role authenticated;
do $$ declare r jsonb;d jsonb:='{"kind":"invoice","label":"Fixture","version":7,"data":{"document":{"id":"unfinished","lines":[{"qty":"","unitCost":"12."}]}}}';begin
 r:=public.a1_save_recovery_draft(current_setting('a1.drafts.id')::uuid,d,0);
 if (r->>'revision')::bigint<>1 or r->>'user_id'<>auth.uid()::text then raise exception 'Missing draft identity';end if;
 if (public.a1_save_recovery_draft(current_setting('a1.drafts.id')::uuid,d,0)->>'revision')::int<>1 then raise exception 'Retry was not idempotent';end if;
 d:=jsonb_set(d,'{label}','"Edited"');perform public.a1_save_recovery_draft(current_setting('a1.drafts.id')::uuid,d,1);
 begin perform public.a1_save_recovery_draft(current_setting('a1.drafts.id')::uuid,jsonb_set(d,'{label}','"Stale"'),1);raise exception 'Stale overwrite allowed';exception when serialization_failure then null;end;
 begin update public.a1_recovery_drafts set user_id=current_setting('a1.drafts.other')::uuid where id=current_setting('a1.drafts.id')::uuid;raise exception 'Owner tampering allowed';exception when insufficient_privilege then null;end;
 begin update public.a1_recovery_drafts set revision=999 where id=current_setting('a1.drafts.id')::uuid;raise exception 'Revision tampering allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('a1.drafts.other'),true);
set local role authenticated;
do $$ begin
 if exists(select 1 from public.a1_recovery_drafts where id=current_setting('a1.drafts.id')::uuid) then raise exception 'Other admin could read private draft';end if;
 update public.a1_recovery_drafts set label='stolen' where id=current_setting('a1.drafts.id')::uuid;if found then raise exception 'Other account updated draft';end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('a1.drafts.owner'),true);
set local role authenticated;
do $$ declare d jsonb:='{"kind":"invoice","label":"Fixture","version":7,"data":{},"deleted":true}';r jsonb;begin
 r:=public.a1_save_recovery_draft(current_setting('a1.drafts.id')::uuid,d,2);
 if r->'payload'<>'{}'::jsonb or r->>'label'<>'Closed draft' then raise exception 'Closed payload retained';end if;
 begin perform public.a1_save_recovery_draft(current_setting('a1.drafts.id')::uuid,'{"kind":"invoice","data":{"text":"offline stale"}}',2);raise exception 'Closed draft resurrected';exception when serialization_failure then null;end;
 begin perform public.a1_save_recovery_draft(gen_random_uuid(),'{"kind":"vault","data":{}}',0);raise exception 'Vault draft allowed';exception when invalid_parameter_value or insufficient_privilege then null;end;
 begin perform public.a1_save_recovery_draft(gen_random_uuid(),'{"kind":"invoice","data":[]}',0);raise exception 'Invalid payload allowed';exception when invalid_parameter_value then null;end;
end $$;
reset role;
update public.a1_staff set is_admin=false where user_id=current_setting('a1.drafts.owner')::uuid;
insert into public.a1_account_profiles(user_id,username,allowed_sections,disabled) values(current_setting('a1.drafts.owner')::uuid,'draft-fixture-'||left(current_setting('a1.drafts.owner'),8),array['main'],false);
set local role authenticated;
do $$ begin
 if exists(select 1 from public.a1_recovery_drafts) then raise exception 'Revoked category can read draft';end if;
 begin perform public.a1_save_recovery_draft(gen_random_uuid(),'{"kind":"invoice","data":{}}',0);raise exception 'Revoked category can save';exception when insufficient_privilege then null;end;
end $$;
reset role;
update public.a1_account_profiles set allowed_sections=array['invoices'],disabled=true where user_id=current_setting('a1.drafts.owner')::uuid;
set local role authenticated;
do $$ begin
 if exists(select 1 from public.a1_recovery_drafts) then raise exception 'Disabled user can read';end if;
 begin perform public.a1_save_recovery_draft(gen_random_uuid(),'{"kind":"invoice","data":{}}',0);raise exception 'Disabled user can save';exception when insufficient_privilege then null;end;
end $$;
reset role;set local role anon;
do $$ begin
 begin perform public.a1_save_recovery_draft(gen_random_uuid(),'{"kind":"invoice","data":{}}',0);raise exception 'Anonymous save allowed';exception when insufficient_privilege then null;end;
 begin perform * from public.a1_recovery_drafts;raise exception 'Anonymous read allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
rollback;
select 'PASS: private owner access, category/disabled/anonymous denial, unfinished fields, idempotent retries, stale conflict, revision protection and closed-draft fencing' as result;
