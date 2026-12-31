-- Phase 3F: Beta 2.0 ($75/mo) wiki copy + corporate carrier inbox guardrail.
-- Idempotent: safe to re-run.

-- 1. Brand wiki offer ladder: any "$50/mo" or "$75/mo, 60-day beta" line becomes the Beta 2.0 wording.
--    (Migration 007 seeded "$50/mo"; the app's repo default is wiki/centravity/brand-and-offer.md.)
update public.brand_wikis
set content_md = regexp_replace(content_md, '\*\*\$(50|75)/mo, 60-day beta\*\*', '**Beta 2.0: $75/month for 60 days**', 'g'),
    updated_at = now()
where workspace_id = 'centravity'
  and content_md ~ '\*\*\$(50|75)/mo, 60-day beta\*\*';

-- 2. Corporate carrier mail servers never receive Centravity cold outreach (mirror of BLOCKED_RECIPIENT_DOMAINS
--    in src/lib/centravity/compliance.ts; keep the two in sync). Subdomains are included.
create or replace function public.centravity_blocked_recipient(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select d.domain
  from (values ('statefarm.com')) as d (domain)
  where lower(split_part(coalesce(p_email, ''), '@', 2)) = d.domain
     or lower(split_part(coalesce(p_email, ''), '@', 2)) like '%.' || d.domain
  limit 1;
$$;

revoke all on function public.centravity_blocked_recipient(text) from public, anon;
grant execute on function public.centravity_blocked_recipient(text) to authenticated, service_role;

-- 3. Queue / send gate now also refuses a blocked recipient (Migration 013 logic otherwise unchanged).
create or replace function public.enforce_centravity_outreach_wall()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_violations text[] := '{}';
  v_hits text[];
  v_blocked text;
begin
  if new.status not in ('ready_to_send', 'queued', 'sent') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = new.status
     and old.subject is not distinct from new.subject
     and old.body_text is not distinct from new.body_text
     and old.to_email is not distinct from new.to_email then
    return new;
  end if;

  v_blocked := public.centravity_blocked_recipient(new.to_email);
  if v_blocked is not null then
    v_violations := v_violations || ('to: corporate carrier inbox @' || v_blocked);
  end if;
  v_hits := public.centravity_outbound_violations(new.subject);
  if cardinality(v_hits) > 0 then v_violations := v_violations || ('subject: ' || array_to_string(v_hits, ', ')); end if;
  v_hits := public.centravity_outbound_violations(new.body_text);
  if cardinality(v_hits) > 0 then v_violations := v_violations || ('body: ' || array_to_string(v_hits, ', ')); end if;

  if cardinality(v_violations) > 0 then
    raise exception using
      errcode = 'check_violation',
      message = 'Centravity compliance wall (step ' || new.step_number || '): ' || array_to_string(v_violations, '; '),
      hint = 'Outbound email must never name a carrier or Stoops Insurance, or go to a corporate carrier inbox.';
  end if;
  return new;
end;
$$;

drop trigger if exists centravity_outreach_wall on public.outreach_emails;
create trigger centravity_outreach_wall
  before insert or update of status, subject, body_text, to_email on public.outreach_emails
  for each row execute function public.enforce_centravity_outreach_wall();

revoke all on function public.enforce_centravity_outreach_wall() from public, anon, authenticated;
