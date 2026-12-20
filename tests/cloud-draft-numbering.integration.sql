-- LOCAL ONLY: PostgreSQL sequences intentionally do not roll back. Never run this on production.
begin;
select set_config('a1.number.owner',(select user_id::text from public.a1_staff limit 1),true),set_config('a1.number.session',gen_random_uuid()::text,true);
insert into auth.sessions(id,user_id) values(current_setting('a1.number.session')::uuid,current_setting('a1.number.owner')::uuid);
insert into public.a1_activity_sessions(user_id,auth_session_id,display_name,idle_exempt) values(current_setting('a1.number.owner')::uuid,current_setting('a1.number.session')::uuid,'Number fixture',true);
select set_config('request.jwt.claim.sub',current_setting('a1.number.owner'),true),set_config('request.jwt.claims',jsonb_build_object('session_id',current_setting('a1.number.session'))::text,true);
update a1_cloud_drafts_private.settings set enabled=true,writes=0;
set local role authenticated;
do $$ declare r jsonb; first jsonb; input jsonb; did uuid; t text;begin
 foreach t in array array['invoice-ticket','po-travel'] loop
 did:=gen_random_uuid(); input:=jsonb_build_object('id',did,'payload',jsonb_build_object('document',jsonb_build_object('id','inv-'||did,'number','PREVIEW','type',t,'autoNumber',true)));
 r:=public.a1_cloud_invoice_draft('put',input);if r->>'ok'<>'true' then raise exception 'Draft put failed %',r;end if;
 if exists(select 1 from public.a1_invoices where id='inv-'||did) then raise exception 'Draft created financial record';end if;
 input:=input||'{"revision":1}';r:=public.a1_cloud_invoice_draft('finalize',input);first:=r;
 if r->>'ok'<>'true' or r->'saved'->'document'->>'number'='PREVIEW' then raise exception 'Number assignment failed %',r;end if;
 r:=public.a1_cloud_invoice_draft('finalize',input);if r<>first then raise exception 'Duplicate finalize allocated number';end if;
 end loop;
end $$;
reset role;rollback;
select 'PASS: new invoices and POs get numbers only on atomic, idempotent final save (local fixture only)' as result;
