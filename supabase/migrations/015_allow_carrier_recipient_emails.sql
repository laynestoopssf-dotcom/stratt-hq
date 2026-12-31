-- Phase 3G: agents' carrier inboxes (e.g. first.last.abcd@statefarm.com) are valid Centravity recipients.
-- The compliance wall governs what we write (subject + body), never who it is addressed to.
-- Idempotent: safe to re-run. Migration 014's Beta 2.0 ($75/month) wiki copy is left as is.

-- 1. Outreach gate: back to the Migration 013 copy check on subject + body_text only; to_email is not scanned.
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

revoke all on function public.enforce_centravity_outreach_wall() from public, anon, authenticated;

drop function if exists public.centravity_blocked_recipient(text);

-- 2. Approval gate: routing keys on the draft payload (deal_id, to_email, and event_key, which embeds the
--    recipient address) are not copy. Mirror of ROUTING_FIELDS in src/lib/centravity/compliance.ts.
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
    continue when v_key in ('personalization_rationale', 'deal_id', 'to_email', 'event_key');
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

revoke all on function public.enforce_centravity_task_wall() from public, anon, authenticated;
