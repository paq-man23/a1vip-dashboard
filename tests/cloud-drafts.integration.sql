begin;
select set_config('a1.cloud.owner',gen_random_uuid()::text,true),set_config('a1.cloud.other',gen_random_uuid()::text,true),set_config('a1.cloud.session',gen_random_uuid()::text,true);
insert into auth.users(id,email) select current_setting('a1.cloud.'||k)::uuid,'cloud-'||k||'-fixture@example.invalid' from unnest(array['owner','other']) k;
insert into public.a1_staff(user_id,is_admin) select current_setting('a1.cloud.'||k)::uuid,true from unnest(array['owner','other']) k;
insert into auth.sessions(id,user_id,created_at,updated_at) values(current_setting('a1.cloud.session')::uuid,current_setting('a1.cloud.owner')::uuid,now(),now());
insert into public.a1_activity_sessions(user_id,auth_session_id,display_name,idle_exempt) values(current_setting('a1.cloud.owner')::uuid,current_setting('a1.cloud.session')::uuid,'Cloud fixture',true);
select set_config('request.jwt.claim.sub',current_setting('a1.cloud.owner'),true),set_config('request.jwt.claims',jsonb_build_object('session_id',current_setting('a1.cloud.session'))::text,true);
set local role authenticated;
do $$ declare r jsonb; id uuid:=gen_random_uuid(); body jsonb:='{"document":{"id":"inv-cloud-fixture","type":"invoice-ticket","number":"preview","notes":"unfinished"},"raw":[]}';begin
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',id,'payload',body));if r->>'code'<>'paused' then raise exception 'Drafts must start paused: %',r;end if;
 r:=public.a1_cloud_invoice_draft('settings','{"enabled":true}');if r->>'ok'<>'true' then raise exception 'Enable failed %',r;end if;
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',id,'payload',body));if r->>'revision'<>'1' then raise exception 'Initial save failed %',r;end if;
 r:=public.a1_cloud_invoice_draft('list');if jsonb_array_length(r->'rows')<>1 or (r->'rows'->0)?'payload' then raise exception 'List leaks payload or loses draft %',r;end if;
 r:=public.a1_cloud_invoice_draft('get',jsonb_build_object('id',id));if r->'row'->'payload'<>body then raise exception 'Cross device payload lost';end if;
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',id,'payload',body,'revision',1));if r->>'revision'<>'1' then raise exception 'Identical draft updated';end if;
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',id,'payload',body||'{"raw":[{"value":"changed"}]}','revision',1));if r->>'code'<>'too_soon' then raise exception 'Auto cadence bypassed %',r;end if;
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',id,'payload',body,'revision',0));if r->>'code'<>'conflict' then raise exception 'Stale revision accepted %',r;end if;
 begin perform * from a1_cloud_drafts_private.drafts;raise exception 'Direct private read allowed';exception when insufficient_privilege then null;end;
 begin update a1_cloud_drafts_private.settings set enabled=true;raise exception 'Direct setting write allowed';exception when insufficient_privilege then null;end;
 r:=public.a1_cloud_invoice_draft('discard',jsonb_build_object('id',id,'revision',1));if r->>'ok'<>'true' then raise exception 'Discard failed %',r;end if;
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',id,'payload',body,'revision',2));if r->>'code'<>'closed' then raise exception 'Discarded draft resurrected %',r;end if;
end $$;
reset role;
-- Quota/cadence fixtures manipulate only this transaction's private rows.
update a1_cloud_drafts_private.budgets set requests=0,writes=0;
set local role authenticated;
do $$ declare r jsonb; i int;begin
 for i in 1..7 loop
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',gen_random_uuid(),'payload','{"document":{"id":"inv-budget","type":"po-ticket"}}'::jsonb));
 if i<=6 and r->>'ok'<>'true' then raise exception 'Premature quota %',r;end if;
 if i=7 and r->>'code'<>'rate_limited' then raise exception 'Write cap missing %',r;end if;
 end loop;
end $$;
reset role;
update a1_cloud_drafts_private.budgets set requests=0,writes=0;
update a1_cloud_drafts_private.settings set writes=60,minute=date_trunc('minute',clock_timestamp());
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',gen_random_uuid(),'payload','{"document":{"id":"inv-global","type":"po-travel"}}'::jsonb));if r->>'code'<>'rate_limited' then raise exception 'Global cap missing %',r;end if;end $$;
reset role;
update a1_cloud_drafts_private.settings set writes=0;
-- Bounded request accounting: once capped, even rejected calls do not keep writing counters.
update a1_cloud_drafts_private.budgets set requests=60;
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('list');if r->>'code'<>'rate_limited' then raise exception 'Request cap missing %',r;end if;end $$;
reset role;
update a1_cloud_drafts_private.budgets set requests=0,writes=0;
-- Auto and explicit-save cadence enforced at the database boundary.
select set_config('a1.cloud.cadence',gen_random_uuid()::text,true);
insert into a1_cloud_drafts_private.drafts(owner,id,payload,updated_at) values(current_setting('a1.cloud.owner')::uuid,current_setting('a1.cloud.cadence')::uuid,'{"document":{"id":"inv-cadence","type":"po-ticket"}}',clock_timestamp()-interval '30 seconds');
set local role authenticated;
do $$ declare r jsonb; input jsonb;begin
 input:=jsonb_build_object('id',current_setting('a1.cloud.cadence'),'revision',1,'payload','{"document":{"id":"inv-cadence","type":"po-ticket","notes":"changed"}}'::jsonb);
 r:=public.a1_cloud_invoice_draft('put',input);if r->>'code'<>'too_soon' then raise exception 'Early auto write allowed %',r;end if;
 r:=public.a1_cloud_invoice_draft('put',input||'{"manual":true}');if r->>'revision'<>'2' then raise exception 'Explicit draft save failed %',r;end if;
 r:=public.a1_cloud_invoice_draft('put',jsonb_set(input||'{"manual":true,"revision":2}','{payload,document,notes}','"too early"'));if r->>'code'<>'too_soon' then raise exception 'Manual rapid write accepted %',r;end if;
 r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',gen_random_uuid(),'payload',jsonb_build_object('document',jsonb_build_object('id','inv-huge','type','invoice-ticket','notes',repeat('x',280000)))));if r->>'code'<>'invalid_payload' then raise exception 'Payload limit missing %',r;end if;
end $$;
reset role;
update a1_cloud_drafts_private.drafts set updated_at=clock_timestamp()-interval '11 minutes' where id=current_setting('a1.cloud.cadence')::uuid;
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('put',jsonb_build_object('id',current_setting('a1.cloud.cadence'),'revision',2,'payload','{"document":{"id":"inv-cadence","type":"po-ticket","notes":"after ten minutes"}}'::jsonb));if r->>'revision'<>'3' then raise exception 'Ten minute update failed %',r;end if;end $$;
reset role;
update a1_cloud_drafts_private.budgets set requests=0,writes=0;
update a1_cloud_drafts_private.settings set enabled=false;
-- Existing document finalize uses no sequence and rolls back cleanly on production.
insert into public.a1_invoices(id,number,document,created_by,updated_by) values('inv-cloud-existing-fixture','cloud-existing-fixture','{"id":"inv-cloud-existing-fixture","number":"cloud-existing-fixture","type":"invoice-ticket","notes":"initial"}',current_setting('a1.cloud.owner')::uuid,current_setting('a1.cloud.owner')::uuid);
set local role authenticated;
do $$ declare r jsonb; first jsonb; id uuid:=gen_random_uuid(); input jsonb;begin
 input:=jsonb_build_object('id',id,'baseVersion',1,'payload','{"document":{"id":"inv-cloud-existing-fixture","number":"cloud-existing-fixture","type":"invoice-ticket","notes":"edited"}}'::jsonb);
 r:=public.a1_cloud_invoice_draft('finalize',input);first:=r;
 if r->'saved'->>'version'<>'2' or r->'saved'->'document'->>'number'<>'cloud-existing-fixture' then raise exception 'Existing finalize failed %',r;end if;
 r:=public.a1_cloud_invoice_draft('finalize',input);if r<>first then raise exception 'Repeated save not idempotent %, %',first,r;end if;
 r:=public.a1_cloud_invoice_draft('finalize',jsonb_set(input,'{payload,document,notes}','"late edit"'));if r->>'code'<>'closed' then raise exception 'Late edit overwrote finalized %',r;end if;
 r:=public.a1_cloud_invoice_draft('finalize',jsonb_set(input,'{id}',to_jsonb(gen_random_uuid())));if r->>'code'<>'record_conflict' then raise exception 'Stale financial update allowed %',r;end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('a1.cloud.other'),true);
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('list');if r->>'code'<>'session_ended' then raise exception 'Other account session used %',r;end if;end $$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('a1.cloud.owner'),true);
-- A second valid staff session can never see the owner's private drafts.
insert into auth.sessions(id,user_id) values(gen_random_uuid(),current_setting('a1.cloud.other')::uuid);
insert into public.a1_activity_sessions(user_id,auth_session_id,display_name,idle_exempt) select user_id,id,'Other cloud fixture',true from auth.sessions where user_id=current_setting('a1.cloud.other')::uuid;
select set_config('request.jwt.claim.sub',current_setting('a1.cloud.other'),true),set_config('request.jwt.claims',jsonb_build_object('session_id',(select id from auth.sessions where user_id=current_setting('a1.cloud.other')::uuid limit 1))::text,true);
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('list');if r->'rows'<>'[]'::jsonb then raise exception 'Other account listed private drafts %',r;end if;r:=public.a1_cloud_invoice_draft('get',jsonb_build_object('id',current_setting('a1.cloud.cadence')));if r->'row'<>'null'::jsonb then raise exception 'Other account read private payload %',r;end if;end $$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('a1.cloud.owner'),true),set_config('request.jwt.claims',jsonb_build_object('session_id',current_setting('a1.cloud.session'))::text,true);
update public.a1_staff set is_admin=false where user_id=current_setting('a1.cloud.owner')::uuid;
insert into public.a1_account_profiles(user_id,username,allowed_sections,disabled) values(current_setting('a1.cloud.owner')::uuid,'cloud-fixture-'||left(current_setting('a1.cloud.owner'),8),array['main'],false);
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('list');if r->>'code'<>'access_denied' then raise exception 'Revoked category allowed %',r;end if;end $$;
reset role;
update public.a1_account_profiles set allowed_sections=array['invoices'],disabled=true where user_id=current_setting('a1.cloud.owner')::uuid;
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('list');if r->>'code'<>'access_denied' then raise exception 'Disabled account allowed %',r;end if;end $$;
reset role;
update public.a1_account_profiles set disabled=false where user_id=current_setting('a1.cloud.owner')::uuid;
update public.a1_activity_sessions set ended_at=now() where user_id=current_setting('a1.cloud.owner')::uuid;
set local role authenticated;
do $$ declare r jsonb;begin r:=public.a1_cloud_invoice_draft('list');if r->>'code'<>'session_ended' then raise exception 'Ended activity session accepted %',r;end if;end $$;
reset role;set local role anon;
do $$ begin begin perform public.a1_cloud_invoice_draft('list');raise exception 'Anonymous draft RPC allowed';exception when insufficient_privilege then null;end;end $$;
reset role;
rollback;
select 'PASS: bounded cloud drafts, pause, quotas, versions, cross-device payload, safe conflicts, finalize idempotence and session guards' as result;
