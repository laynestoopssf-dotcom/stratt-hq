-- =============================================================================
-- STRATT HQ - 004 default grants + air-gap edit re-check
-- =============================================================================

-- Future tables created by the migration role get API grants automatically.
-- RLS policies still decide which rows `authenticated` can touch.
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Any change to draft_payload in an air-gapped vault invalidates the Critic
-- verdict. Enforced here so no client path can approve an unreviewed edit.
-- -----------------------------------------------------------------------------
create or replace function public.enforce_air_gap_recheck()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.draft_payload is distinct from old.draft_payload
     and exists (
       select 1 from public.workspaces w
       where w.id = new.workspace_id and w.air_gapped
     )
  then
    new.critic_passed := false;
    if new.status in ('awaiting_layne', 'approved') then
      new.status := 'qc_review';
    end if;
  end if;
  return new;
end;
$$;

create trigger task_queue_air_gap_recheck
  before update of draft_payload on public.task_queue
  for each row execute function public.enforce_air_gap_recheck();
