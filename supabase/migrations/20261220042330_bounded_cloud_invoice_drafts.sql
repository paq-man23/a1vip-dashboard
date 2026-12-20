-- Isolated, bounded recovery storage. Expected outcomes are JSON, never retryable SQL errors.
create schema a1_cloud_drafts_private;
revoke all on schema a1_cloud_drafts_private from public,anon,authenticated;
create table a1_cloud_drafts_private.settings (
 id boolean primary key default true check(id), enabled boolean not null default false,
 minute timestamptz not null default now(), writes integer not null default 0,
 changed_by uuid, changed_at timestamptz
);
insert into a1_cloud_drafts_private.settings(id) values(true);
create table a1_cloud_drafts_private.budgets (
 owner uuid primary key references auth.users on delete cascade,
 minute timestamptz not null, requests integer not null, writes integer not null
);
create table a1_cloud_drafts_private.drafts (
 owner uuid not null references auth.users on delete cascade, id uuid not null,
 payload jsonb not null, base_version bigint, revision bigint not null default 1,
 state text not null default 'active' check(state in ('active','finalized','discarded')),
 updated_at timestamptz not null default now(), result jsonb,
 primary key(owner,id), check(octet_length(payload::text)<=262144)
);
create index active_cloud_drafts on a1_cloud_drafts_private.drafts(owner,updated_at desc) where state='active';
alter table a1_cloud_drafts_private.settings enable row level security;
alter table a1_cloud_drafts_private.budgets enable row level security;
alter table a1_cloud_drafts_private.drafts enable row level security;
revoke all on all tables in schema a1_cloud_drafts_private from public,anon,authenticated;

create function a1_cloud_drafts_private.request(p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='250ms' set statement_timeout='3s' as $$
declare
 actor uuid:=auth.uid(); sid uuid; stamp timestamptz:=clock_timestamp(); bucket timestamptz:=date_trunc('minute',stamp);
 cfg a1_cloud_drafts_private.settings; budget a1_cloud_drafts_private.budgets;
 draft a1_cloud_drafts_private.drafts; did uuid; body jsonb; doc jsonb; result jsonb; ver bigint; learned jsonb; actual_number text; candidate bigint; attempt integer; violated text;
begin
 if actor is null or not public.a1_can_access('invoices') or not exists(select 1 from public.a1_staff where user_id=actor)
 or exists(select 1 from public.a1_account_profiles where user_id=actor and disabled) then return jsonb_build_object('ok',false,'code','access_denied');end if;
 begin sid:=(auth.jwt()->>'session_id')::uuid;exception when invalid_text_representation then return jsonb_build_object('ok',false,'code','session_ended');end;
 if not exists(select 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>stamp))
 or not exists(select 1 from public.a1_activity_sessions where user_id=actor and auth_session_id=sid and ended_at is null and (public.a1_is_admin() or last_active_at>stamp-interval '20 minutes'))
 then return jsonb_build_object('ok',false,'code','session_ended');end if;
 if jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>270336 then return jsonb_build_object('ok',false,'code','invalid_payload');end if;
 if p_action not in ('list','get','put','discard','finalize','settings') or p_action is null then return jsonb_build_object('ok',false,'code','invalid_action');end if;
 -- Try locks return immediately. One small request at a time per user, no lock queue.
 if not pg_try_advisory_xact_lock(hashtextextended('a1-cloud-drafts:'||actor::text,0)) then return jsonb_build_object('ok',false,'code','busy');end if;
 select * into budget from a1_cloud_drafts_private.budgets where owner=actor;
 if budget.minute=bucket and budget.requests>=60 then return jsonb_build_object('ok',false,'code','rate_limited');end if;
 insert into a1_cloud_drafts_private.budgets values(actor,bucket,1,0)
 on conflict(owner) do update set minute=bucket,requests=case when budgets.minute=bucket then budgets.requests+1 else 1 end,writes=case when budgets.minute=bucket then budgets.writes else 0 end
 returning * into budget;
 select * into cfg from a1_cloud_drafts_private.settings where id;
 if p_action='settings' then
  if not public.a1_is_admin() then return jsonb_build_object('ok',false,'code','access_denied');end if;
  if not pg_try_advisory_xact_lock(hashtextextended('a1-cloud-drafts-global',0)) then return jsonb_build_object('ok',false,'code','busy');end if;
  if jsonb_typeof(p_input->'enabled') is distinct from 'boolean' then return jsonb_build_object('ok',false,'code','invalid_payload');end if;
  update a1_cloud_drafts_private.settings set enabled=(p_input->>'enabled')::boolean,changed_by=actor,changed_at=stamp where id;
  return jsonb_build_object('ok',true,'enabled',(p_input->>'enabled')::boolean);
 end if;
 if p_action='list' then
  return jsonb_build_object('ok',true,'enabled',cfg.enabled,'rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'revision',revision,'updatedAt',updated_at,'type',payload->'document'->>'type','label','DRAFT-'||left(id::text,8),'baseVersion',base_version) order by updated_at desc) from a1_cloud_drafts_private.drafts where owner=actor and state='active'),'[]'::jsonb));
 end if;
 begin did:=(p_input->>'id')::uuid;exception when invalid_text_representation then return jsonb_build_object('ok',false,'code','invalid_id');end;
 if did is null then return jsonb_build_object('ok',false,'code','invalid_id');end if;
 select * into draft from a1_cloud_drafts_private.drafts where owner=actor and id=did;
 if p_action='get' then
  return jsonb_build_object('ok',true,'row',case when draft.id is not null then jsonb_build_object('id',draft.id,'payload',draft.payload,'baseVersion',draft.base_version,'revision',draft.revision,'state',draft.state,'updatedAt',draft.updated_at) else null end);
 end if;
 body:=p_input->'payload';doc:=body->'document';
 if p_action in ('put','finalize') and (jsonb_typeof(body) is distinct from 'object' or jsonb_typeof(doc) is distinct from 'object' or octet_length(body::text)>262144 or coalesce(doc->>'id','')!~'^inv-[A-Za-z0-9-]+$' or coalesce(doc->>'type','') not in ('invoice-ticket','invoice-travel','po-ticket','po-travel')) then return jsonb_build_object('ok',false,'code','invalid_payload');end if;
 if draft.state='finalized' and p_action='finalize' and draft.payload->'document'=doc then return jsonb_build_object('ok',true,'saved',draft.result,'revision',draft.revision,'updatedAt',draft.updated_at);end if;
 if draft.id is not null and draft.state<>'active' then return jsonb_build_object('ok',false,'code','closed');end if;
 if draft.id is not null and draft.revision is distinct from (p_input->>'revision')::bigint then return jsonb_build_object('ok',false,'code','conflict');end if;
 if p_action='put' and not cfg.enabled then return jsonb_build_object('ok',false,'code','paused');end if;
 if p_action='put' and draft.payload=body and draft.base_version is not distinct from (p_input->>'baseVersion')::bigint then return jsonb_build_object('ok',true,'revision',draft.revision,'updatedAt',draft.updated_at);end if;
 if p_action='put' and draft.id is not null and stamp<draft.updated_at+(case when p_input->>'manual'='true' then interval '15 seconds' else interval '10 minutes' end) then return jsonb_build_object('ok',false,'code','too_soon');end if;
 if draft.id is null and p_action='discard' then return jsonb_build_object('ok',false,'code','missing');end if;
 if draft.id is null and (select count(*) from a1_cloud_drafts_private.drafts where owner=actor and state='active')>=100 then return jsonb_build_object('ok',false,'code','draft_limit');end if;
 if budget.writes>=6 then return jsonb_build_object('ok',false,'code','rate_limited');end if;
 if not pg_try_advisory_xact_lock(hashtextextended('a1-cloud-drafts-global',0)) then return jsonb_build_object('ok',false,'code','busy');end if;
 select * into cfg from a1_cloud_drafts_private.settings where id;
 if p_action='put' and not cfg.enabled then return jsonb_build_object('ok',false,'code','paused');end if;
 if cfg.minute=bucket and cfg.writes>=60 then return jsonb_build_object('ok',false,'code','rate_limited');end if;
 update a1_cloud_drafts_private.settings set minute=bucket,writes=case when minute=bucket then writes+1 else 1 end where id;
 update a1_cloud_drafts_private.budgets set writes=writes+1 where owner=actor;
 if p_action='finalize' then
  ver:=(p_input->>'baseVersion')::bigint;
  if draft.id is not null and draft.base_version is distinct from ver then return jsonb_build_object('ok',false,'code','conflict');end if;
  -- Share the established creation lock and numbering sequences; never queue or loop indefinitely.
  if not pg_try_advisory_xact_lock(hashtextextended('a1-new-invoice:'||(doc->>'id'),0)) then return jsonb_build_object('ok',false,'code','busy');end if;
  select jsonb_build_object('clientCompanies',jsonb_build_array(doc->>'clientCompany'),'clientContacts',jsonb_build_array(doc->>'clientContact'),'clientEmails',jsonb_build_array(doc->>'clientEmail'),'clientPhones',jsonb_build_array(doc->>'clientPhone'),'terms',jsonb_build_array(doc->>'terms'),'paymentTypes',jsonb_build_array(doc->>'paymentType'),'deliveryMethods',jsonb_build_array(doc->>'deliveryMethod'),'eventNames',coalesce((select jsonb_agg(v->>'eventName') from jsonb_array_elements(case when jsonb_typeof(doc->'lines')='array' then doc->'lines' else '[]'::jsonb end) with ordinality as e(v,n) where n<=50),'[]'::jsonb),'venues',coalesce((select jsonb_agg(v->>'venue') from jsonb_array_elements(case when jsonb_typeof(doc->'lines')='array' then doc->'lines' else '[]'::jsonb end) with ordinality as e(v,n) where n<=50),'[]'::jsonb)) into learned;
  begin
   if ver is not null then
    select number into actual_number from public.a1_invoices where id=doc->>'id';
    if actual_number is not null then doc:=jsonb_set(doc,'{number}',to_jsonb(actual_number));end if;
   end if;
   if ver is null then
    if exists(select 1 from public.a1_invoices where id=doc->>'id') then return jsonb_build_object('ok',false,'code','record_conflict');end if;
    for attempt in 1..20 loop
     candidate:=case when doc->>'type' like 'po-%' then nextval('public.a1_purchase_order_number_seq') else nextval('public.a1_invoice_number_seq') end;
     if exists(select 1 from public.a1_invoices where number=candidate::text) then continue;end if;
     begin
      result:=public.a1_save_invoice(doc||jsonb_build_object('number',candidate::text,'autoNumber',false,'numberAssignedByDB',true,'origin','a1'),null,learned);
      exit;
     exception when unique_violation then
      get stacked diagnostics violated=constraint_name;
      if violated<>'a1_invoices_number_key' then return jsonb_build_object('ok',false,'code','record_conflict');end if;
     end;
    end loop;
    if result is null then return jsonb_build_object('ok',false,'code','number_unavailable');end if;
   else result:=public.a1_save_invoice(doc,ver,learned);end if;
  exception when raise_exception or unique_violation or lock_not_available then return jsonb_build_object('ok',false,'code','record_conflict');end;
 end if;
 insert into a1_cloud_drafts_private.drafts(owner,id,payload,base_version,revision,state,updated_at,result)
 values(actor,did,case when p_action='discard' then '{}'::jsonb else body end,(p_input->>'baseVersion')::bigint,coalesce(draft.revision,0)+1,case p_action when 'finalize' then 'finalized' when 'discard' then 'discarded' else 'active' end,stamp,result)
 on conflict(owner,id) do update set payload=excluded.payload,base_version=excluded.base_version,revision=excluded.revision,state=excluded.state,updated_at=excluded.updated_at,result=excluded.result;
 return jsonb_build_object('ok',true,'revision',coalesce(draft.revision,0)+1,'updatedAt',stamp,'saved',result);
exception when invalid_text_representation or numeric_value_out_of_range then return jsonb_build_object('ok',false,'code','invalid_payload');
 when lock_not_available or query_canceled then return jsonb_build_object('ok',false,'code','busy');
end $$;
revoke all on function a1_cloud_drafts_private.request(text,jsonb) from public,anon,authenticated;
grant usage on schema a1_cloud_drafts_private to authenticated;
grant execute on function a1_cloud_drafts_private.request(text,jsonb) to authenticated;
create function public.a1_cloud_invoice_draft(p_action text,p_input jsonb default '{}') returns jsonb language sql security invoker set search_path='' as $$ select a1_cloud_drafts_private.request(p_action,p_input) $$;
revoke all on function public.a1_cloud_invoice_draft(text,jsonb) from public,anon;
grant execute on function public.a1_cloud_invoice_draft(text,jsonb) to authenticated;
