-- Draft autosave is now device-local. Old browser tabs must fail once, without
-- entering PostgREST's automatic SQLSTATE 40001 transaction retry loop.
-- Existing cloud copies remain readable under their original owner/category RLS.
create or replace function public.a1_save_recovery_draft(p_id uuid,p_draft jsonb,p_expected_revision bigint default 0)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 raise sqlstate 'PT410' using message='Database draft autosave is disabled. Update the dashboard to save drafts on this device.';
end $$;
create or replace function public.a1_stamp_recovery_draft() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then new.revision:=1;new.created_at:=now();
 else
  if old.deleted then raise sqlstate 'PT409' using message='Draft was already closed';end if;
  new.revision:=old.revision+1;new.created_at:=old.created_at;
 end if;
 new.updated_at:=now();
 if new.deleted then new.payload:='{}';new.label:='Closed draft';new.source_id:=null;new.source_revision:=null;end if;
 return new;
end $$;
revoke insert(id,kind,label,payload,base_version,deleted,source_id,source_revision),update(label,payload,base_version,deleted,source_id,source_revision) on public.a1_recovery_drafts from authenticated;
revoke insert,update,delete on public.a1_recovery_drafts from authenticated;
comment on table public.a1_recovery_drafts is 'Legacy read-only recovery copies. New drafts are saved on the originating browser/device.';
