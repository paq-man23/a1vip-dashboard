-- Private recovery copies, separate from shared financial/contact records.
create function public.a1_draft_section(p_kind text) returns text
language sql immutable set search_path='' as $$
 select case p_kind when 'invoice' then 'invoices' when 'letter' then 'formLetter' when 'itinerary' then 'tripItinerary' when 'customer' then 'customers' when 'vendor' then 'vendors' when 'season' then 'seasonTickets' end
$$;
revoke all on function public.a1_draft_section(text) from public,anon;
grant execute on function public.a1_draft_section(text) to authenticated;
create table public.a1_recovery_drafts(
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 id uuid not null,
 kind text not null check(kind in ('invoice','letter','itinerary','customer','vendor','season')),
 section text generated always as(public.a1_draft_section(kind)) stored,
 label text not null check(length(label)<=200),
 payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=1048576),
 base_version bigint check(base_version is null or base_version>=0),
 source_id uuid, source_revision bigint check(source_revision is null or source_revision>=0),
 revision bigint not null default 1 check(revision>0),
 deleted boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(user_id,id)
);
alter table public.a1_recovery_drafts enable row level security;
revoke all on public.a1_recovery_drafts from public,anon,authenticated;
grant select on public.a1_recovery_drafts to authenticated;
grant insert(id,kind,label,payload,base_version,deleted,source_id,source_revision),update(label,payload,base_version,deleted,source_id,source_revision) on public.a1_recovery_drafts to authenticated;
create policy own_drafts on public.a1_recovery_drafts for all to authenticated
 using(user_id=(select auth.uid()) and public.a1_can_access(section) and not coalesce((select disabled from public.a1_account_profiles where user_id=(select auth.uid())),false))
 with check(user_id=(select auth.uid()) and public.a1_can_access(section) and not coalesce((select disabled from public.a1_account_profiles where user_id=(select auth.uid())),false));
create function public.a1_stamp_recovery_draft() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then new.revision:=1;new.created_at:=now();
 else
  if old.deleted then raise serialization_failure using message='Draft was already closed';end if;
  new.revision:=old.revision+1;new.created_at:=old.created_at;
 end if;
 new.updated_at:=now();
 if new.deleted then new.payload:='{}';new.label:='Closed draft';new.source_id:=null;new.source_revision:=null;end if;
 return new;
end $$;
revoke all on function public.a1_stamp_recovery_draft() from public,anon,authenticated;
create trigger recovery_draft_stamp before insert or update on public.a1_recovery_drafts for each row execute function public.a1_stamp_recovery_draft();
create function public.a1_save_recovery_draft(p_id uuid,p_draft jsonb,p_expected_revision bigint default 0)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.a1_recovery_drafts; closed boolean:=coalesce((p_draft->>'deleted')::boolean,false);k text:=p_draft->>'kind';
begin
 if auth.uid() is null or not public.a1_can_access(public.a1_draft_section(k)) or coalesce((select disabled from public.a1_account_profiles where user_id=auth.uid()),false) then raise insufficient_privilege using message='Draft category access required';end if;
 if p_id is null or p_expected_revision is null or p_expected_revision<0 or public.a1_draft_section(k) is null or jsonb_typeof(p_draft->'data') is distinct from 'object' then raise invalid_parameter_value using message='Invalid recovery draft';end if;
 select * into r from public.a1_recovery_drafts where user_id=auth.uid() and id=p_id for update;
 if not found and p_expected_revision=0 then
  insert into public.a1_recovery_drafts(id,kind,label,payload,base_version,deleted,source_id,source_revision)
   values(p_id,k,left(coalesce(p_draft->>'label','Untitled'),200),p_draft->'data',(p_draft->>'version')::bigint,closed,(p_draft->'source'->>'id')::uuid,(p_draft->'source'->>'cloudRevision')::bigint)
   on conflict(user_id,id) do nothing returning * into r;
  if found then return to_jsonb(r);end if;
  select * into r from public.a1_recovery_drafts where user_id=auth.uid() and id=p_id for update;
 end if;
 if r.id is null or r.kind<>k then raise serialization_failure using message='Draft changed on another device';end if;
 if r.deleted and closed then return to_jsonb(r);end if;
 if not r.deleted and not closed and r.payload=p_draft->'data' and r.base_version is not distinct from (p_draft->>'version')::bigint and r.label=left(coalesce(p_draft->>'label','Untitled'),200) and r.source_id is not distinct from (p_draft->'source'->>'id')::uuid and r.source_revision is not distinct from (p_draft->'source'->>'cloudRevision')::bigint then return to_jsonb(r);end if;
 if r.deleted or r.revision<>p_expected_revision then raise serialization_failure using message='Draft changed on another device';end if;
 update public.a1_recovery_drafts set payload=p_draft->'data',label=left(coalesce(p_draft->>'label','Untitled'),200),base_version=(p_draft->>'version')::bigint,deleted=closed,source_id=(p_draft->'source'->>'id')::uuid,source_revision=(p_draft->'source'->>'cloudRevision')::bigint where user_id=auth.uid() and id=p_id and revision=p_expected_revision returning * into r;
 if not found then raise serialization_failure using message='Draft changed on another device';end if;
 return to_jsonb(r);
end $$;
revoke all on function public.a1_save_recovery_draft(uuid,jsonb,bigint) from public,anon;
grant execute on function public.a1_save_recovery_draft(uuid,jsonb,bigint) to authenticated;
