-- Phase 3D: Centravity hard outbound compliance wall + warmup send queue.
-- Prospects are mined internally from captive agency directories; outbound copy must never name a carrier
-- or Layne's insurance-practice identities. The app checks this before every approve, queue, and send
-- (src/lib/centravity/compliance.ts); these triggers make the database refuse it too.

-- 1. Deterministic term list (mirror of CENTRAVITY_FORBIDDEN_TERMS; keep the two in sync).
create or replace function public.centravity_outbound_violations(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(t.term order by t.ord), '{}')
  from (values
    (1, 'like a good neighbor', '(^|[^a-z0-9])like[\s._-]*a[\s._-]*good[\s._-]*neighbou?r([^a-z0-9]|$)'),
    (2, 'stoops insurance',     '(^|[^a-z0-9])stoops[\s._-]*insurance([^a-z0-9]|$)'),
    (3, 'inwinsurancegroup',    'inwinsurancegroup'),
    (4, 'beardedagentnw',       'beardedagentnw'),
    (5, 'laynestoopssf',        'laynestoopssf'),
    (6, 'good neighbor',        '(^|[^a-z0-9])good[\s._-]*neighbou?r([^a-z0-9]|$)'),
    (7, 'bearded agent',        '(^|[^a-z0-9])bearded[\s._-]*agent([^a-z0-9]|$)'),
    (8, 'state farm',           '(^|[^a-z0-9])state[\s._-]*farm([^a-z0-9]|$)'),
    (9, 'statefarm',            'statefarm')
  ) as t (ord, term, pattern)
  where coalesce(p_text, '') ~* t.pattern;
$$;

revoke all on function public.centravity_outbound_violations(text) from public, anon;
grant execute on function public.centravity_outbound_violations(text) to authenticated, service_role;

-- 2. Approval gate: a Centravity outbound draft cannot reach awaiting_layne / approved with a forbidden term.
--    demo_precall_brief is Layne's internal brief and personalization_rationale is never sent.
create or replace function public.enforce_centravity_task_wall()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_key text;
  v_value jsonb;
  v_hits text[];
  v_violations text[] := '{}';
begin
  if new.workspace_id <> 'centravity'
     or new.skill_name = 'demo_precall_brief'
     or new.status not in ('awaiting_layne', 'approved')
     or jsonb_typeof(new.draft_payload) <> 'object' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = new.status and old.draft_payload is not distinct from new.draft_payload then
    return new;
  end if;

  for v_key, v_value in select key, value from jsonb_each(new.draft_payload) loop
    continue when v_key = 'personalization_rationale';
    v_hits := public.centravity_outbound_violations(
      case jsonb_typeof(v_value) when 'string' then v_value #>> '{}' else v_value::text end
    );
    if cardinality(v_hits) > 0 then
      v_violations := v_violations || (v_key || ': ' || array_to_string(v_hits, ', '));
    end if;
  end loop;

  if cardinality(v_violations) > 0 then
    raise exception using
      errcode = 'check_violation',
      message = 'Centravity compliance wall: ' || array_to_string(v_violations, '; '),
      hint = 'Outbound copy must never name a carrier or Stoops Insurance. Edit the draft and re-run the QC Critic.';
  end if;
  return new;
end;
$$;

drop trigger if exists centravity_task_wall on public.task_queue;
create trigger centravity_task_wall
  before insert or update of status, draft_payload on public.task_queue
  for each row execute function public.enforce_centravity_task_wall();

-- 3. Send queue: excess approved sends wait for the next weekday window instead of failing.
alter table public.outreach_emails drop constraint if exists outreach_emails_status_check;
alter table public.outreach_emails
  add constraint outreach_emails_status_check
  check (status in ('draft', 'ready_to_send', 'queued', 'sent', 'suppressed', 'failed'));

alter table public.outreach_emails add column if not exists scheduled_for timestamptz;
alter table public.outreach_emails
  add constraint outreach_emails_queued_fields_chk check (status <> 'queued' or scheduled_for is not null);

create index if not exists outreach_emails_queued_idx
  on public.outreach_emails (scheduled_for, step_number) where status = 'queued';

-- 4. Queue / send gate: a step cannot become ready_to_send, queued, or sent with a forbidden term.
create or replace function public.enforce_centravity_outreach_wall()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_violations text[] := '{}';
  v_hits text[];
begin
  if new.status not in ('ready_to_send', 'queued', 'sent') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = new.status
     and old.subject is not distinct from new.subject
     and old.body_text is not distinct from new.body_text then
    return new;
  end if;

  v_hits := public.centravity_outbound_violations(new.subject);
  if cardinality(v_hits) > 0 then v_violations := v_violations || ('subject: ' || array_to_string(v_hits, ', ')); end if;
  v_hits := public.centravity_outbound_violations(new.body_text);
  if cardinality(v_hits) > 0 then v_violations := v_violations || ('body: ' || array_to_string(v_hits, ', ')); end if;

  if cardinality(v_violations) > 0 then
    raise exception using
      errcode = 'check_violation',
      message = 'Centravity compliance wall (step ' || new.step_number || '): ' || array_to_string(v_violations, '; '),
      hint = 'Outbound copy must never name a carrier or Stoops Insurance.';
  end if;
  return new;
end;
$$;

drop trigger if exists centravity_outreach_wall on public.outreach_emails;
create trigger centravity_outreach_wall
  before insert or update of status, subject, body_text on public.outreach_emails
  for each row execute function public.enforce_centravity_outreach_wall();

revoke all on function public.enforce_centravity_task_wall() from public, anon, authenticated;
revoke all on function public.enforce_centravity_outreach_wall() from public, anon, authenticated;
