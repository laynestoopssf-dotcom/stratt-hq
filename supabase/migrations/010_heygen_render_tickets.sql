-- =============================================================================
-- 010: HeyGen render tickets (Stoops Insurance "Bearded Agent" reels)
--
-- 1. dev_handoffs.handoff_kind + render_spec: a Q-SPEC ticket can now be a
--    HeyGen render job that Q executes in Cursor through the HeyGen OAuth MCP.
--    One render ticket per source mission.
-- 2. The air-gap re-check trigger ignores validated render metadata keys
--    (heygen_*), so writing the rendered video URL back onto an approved
--    Stoops mission does not reset its Critic verdict. Any other draft change
--    still does.
-- 3. The Stoops Insurance Supervisor card lists the new playbook.
-- =============================================================================

alter table public.dev_handoffs
  add column handoff_kind text not null default 'code',
  add column render_spec jsonb;

alter table public.dev_handoffs
  add constraint dev_handoffs_kind_chk check (handoff_kind in ('code', 'heygen_render')),
  add constraint dev_handoffs_render_spec_chk check (
    case handoff_kind
      when 'heygen_render' then
        render_spec is not null
        and jsonb_typeof(render_spec) = 'object'
        and jsonb_typeof(render_spec -> 'spoken_script') = 'string'
        and length(render_spec ->> 'spoken_script') between 1 and 4000
        and jsonb_typeof(render_spec -> 'mcp_args') = 'object'
        and render_spec ->> 'aspect_ratio' = '9:16'
        and source_task_id is not null
      else render_spec is null
    end
  );

create unique index dev_handoffs_render_source_uniq
  on public.dev_handoffs (source_task_id)
  where handoff_kind = 'heygen_render';

-- -----------------------------------------------------------------------------
-- Render metadata exemption for the air-gap re-check
-- -----------------------------------------------------------------------------
create or replace function public.validate_render_metadata(payload jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(
    jsonb_typeof(value) = 'string'
    and case key
      when 'heygen_video_id' then value #>> '{}' ~ '^[A-Za-z0-9_-]{6,128}$'
      when 'heygen_rendered_at' then value #>> '{}' ~ '^\d{4}-\d{2}-\d{2}T[0-9:.]+(Z|[+-]\d{2}:?\d{2})$'
      when 'heygen_render_engine' then value #>> '{}' ~ '^[a-z0-9_-]{1,40}$'
      when 'heygen_spec_code' then value #>> '{}' ~ '^Q-SPEC-[A-Z]{2}-\d{3,}$'
      else value #>> '{}' ~ '^https://[^\s<>"]+$' and length(value #>> '{}') <= 2000
    end
  ), true)
  from jsonb_each(payload)
  where key in (
    'heygen_video_id', 'heygen_video_url', 'heygen_share_url', 'heygen_thumbnail_url',
    'heygen_subtitle_url', 'heygen_rendered_at', 'heygen_render_engine', 'heygen_spec_code'
  );
$$;

create or replace function public.enforce_air_gap_recheck()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  render_keys constant text[] := array[
    'heygen_video_id', 'heygen_video_url', 'heygen_share_url', 'heygen_thumbnail_url',
    'heygen_subtitle_url', 'heygen_rendered_at', 'heygen_render_engine', 'heygen_spec_code'
  ];
  old_copy jsonb;
  new_copy jsonb;
begin
  if new.draft_payload is distinct from old.draft_payload
     and exists (
       select 1 from public.workspaces w
       where w.id = new.workspace_id and w.air_gapped
     )
  then
    if jsonb_typeof(new.draft_payload) = 'object' and jsonb_typeof(old.draft_payload) = 'object' then
      old_copy := old.draft_payload - render_keys;
      new_copy := new.draft_payload - render_keys;
    else
      old_copy := old.draft_payload;
      new_copy := new.draft_payload;
    end if;

    if jsonb_typeof(new.draft_payload) = 'object' and not public.validate_render_metadata(new.draft_payload) then
      raise exception 'Invalid HeyGen render metadata in draft_payload'
        using errcode = '23514',
              hint = 'heygen_* URLs must be https, heygen_video_id alphanumeric, heygen_rendered_at ISO-8601.';
    end if;

    if new_copy is distinct from old_copy then
      new.critic_passed := false;
      if new.status in ('awaiting_layne', 'approved') then
        new.status := 'qc_review';
      end if;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.validate_render_metadata(jsonb) from public, anon;
grant execute on function public.validate_render_metadata(jsonb) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Stoops Insurance Supervisor: advertise the reel playbook
-- -----------------------------------------------------------------------------
update public.agent_cards
   set capabilities = case
         when 'heygen_reel_scripting' = any (capabilities) then capabilities
         else array_append(capabilities, 'heygen_reel_scripting')
       end,
       card = card || jsonb_build_object(
         'skills', jsonb_build_array('local_video_and_partner_hook', 'bearded_agent_heygen_reel'),
         'render_path', 'HeyGen OAuth MCP via Q (dev_handoffs heygen_render)'
       )
 where agent_key = 'stoops_spokane.supervisor';
