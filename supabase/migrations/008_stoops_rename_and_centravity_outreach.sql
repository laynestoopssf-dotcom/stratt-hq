-- =============================================================================
-- 008: "Stoops Insurance" display rename + Centravity lead -> outreach -> demo loop
--   * Display names only: the workspace_slug enum value stays 'stoops_spokane' so migrations,
--     foreign keys, and webhook URLs are untouched. The air-gap wall is unchanged.
--   * task_queue.deal_id links outreach drafts, pre-call briefs, and no-show follow-ups to their card.
--   * outreach_emails: the three cold-outreach steps per Centravity prospect, sent by Layne via Resend.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Stoops Spokane -> Stoops Insurance (labels only)
-- -----------------------------------------------------------------------------
update public.workspaces
   set display_name = 'Stoops Insurance - The Bearded Agent'
 where id = 'stoops_spokane';

update public.agent_cards
   set name = replace(name, 'Stoops Spokane', 'Stoops Insurance')
 where name like '%Stoops Spokane%';

update public.brand_wikis
   set content_md = replace(content_md, 'Stoops Spokane', 'Stoops Insurance')
 where content_md like '%Stoops Spokane%';

update public.brand_wikis
   set title = 'Stoops Insurance - The Bearded Agent Public Brand & Air-Gap Wall'
 where workspace_id = 'stoops_spokane' and slug = 'public-brand-and-airgap';

-- -----------------------------------------------------------------------------
-- Vault isolation helper: a row may only point at a deal / task in its own vault
-- -----------------------------------------------------------------------------
create or replace function public.enforce_same_vault_links()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  linked public.workspace_slug;
  deal_changed boolean := true;
  task_changed boolean := true;
begin
  -- Only links that changed are re-validated, so FK actions (set null) during cascading deletes pass.
  -- IF branches (not OR) keep OLD untouched on INSERT, and task_queue rows have no task_id field.
  if tg_op = 'UPDATE' then
    if new.workspace_id is not distinct from old.workspace_id then
      deal_changed := new.deal_id is distinct from old.deal_id;
      if tg_table_name = 'outreach_emails' then
        task_changed := new.task_id is distinct from old.task_id;
      end if;
    end if;
  end if;

  if new.deal_id is not null and deal_changed then
    select workspace_id into linked from public.pipeline_deals where id = new.deal_id;
    if linked is distinct from new.workspace_id then
      raise exception 'Vault isolation: deal % belongs to %, not %', new.deal_id, linked, new.workspace_id
        using errcode = 'check_violation';
    end if;
  end if;
  if tg_table_name = 'outreach_emails' then
    if new.task_id is not null and task_changed then
      select workspace_id into linked from public.task_queue where id = new.task_id;
      if linked is distinct from new.workspace_id then
        raise exception 'Vault isolation: task % belongs to %, not %', new.task_id, linked, new.workspace_id
          using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- task_queue.deal_id
-- -----------------------------------------------------------------------------
alter table public.task_queue
  add column deal_id uuid references public.pipeline_deals (id) on delete set null;

create index task_queue_deal_id_idx on public.task_queue (deal_id) where deal_id is not null;

create trigger task_queue_same_vault_links
  before insert or update of deal_id, workspace_id on public.task_queue
  for each row execute function public.enforce_same_vault_links();

-- -----------------------------------------------------------------------------
-- outreach_emails (Centravity only)
-- -----------------------------------------------------------------------------
create table public.outreach_emails (
  id           uuid primary key default gen_random_uuid(),
  workspace_id public.workspace_slug not null default 'centravity' check (workspace_id = 'centravity'),
  deal_id      uuid not null references public.pipeline_deals (id) on delete cascade,
  task_id      uuid references public.task_queue (id) on delete set null,
  step_number  integer not null check (step_number between 1 and 3),
  to_email     text not null check (to_email = lower(to_email) and to_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  to_name      text,
  agency_name  text,
  subject      text not null check (char_length(subject) between 1 and 200),
  body_text    text not null check (char_length(body_text) between 1 and 5000),
  status       text not null default 'draft'
    check (status in ('draft', 'ready_to_send', 'sent', 'suppressed', 'failed')),
  resend_id    text,
  sent_at      timestamptz,
  error_note   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (deal_id, step_number),
  constraint outreach_emails_sent_fields_chk check (status <> 'sent' or (sent_at is not null and resend_id is not null))
);

create index outreach_emails_task_id_idx on public.outreach_emails (task_id) where task_id is not null;
create index outreach_emails_sent_at_idx on public.outreach_emails (sent_at) where status = 'sent';

create trigger outreach_emails_set_updated_at
  before update on public.outreach_emails
  for each row execute function public.set_updated_at();

create trigger outreach_emails_same_vault_links
  before insert or update of deal_id, task_id, workspace_id on public.outreach_emails
  for each row execute function public.enforce_same_vault_links();

alter table public.outreach_emails enable row level security;

create policy outreach_emails_owner_all on public.outreach_emails
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

grant select, insert, update, delete on public.outreach_emails to authenticated, service_role;
revoke all on public.outreach_emails from anon;
revoke truncate, references, trigger on public.outreach_emails from anon, authenticated, service_role;

alter table public.outreach_emails replica identity full;
alter publication supabase_realtime add table public.outreach_emails;
