-- =============================================================================
-- 011: Burned-in caption cuts + Lorretta handoff metadata (Stoops Insurance reels)
--
-- 1. One list of draft_payload metadata keys (public.reel_metadata_keys()) that
--    the air-gap re-check treats as non-copy: the 010 heygen_* render keys plus
--    heygen_captioned_video_url and the Lorretta handoff keys (status, cut,
--    timestamps, Google Drive and Trello links). Writing them never resets the
--    Critic verdict; every value is validated.
-- 2. public.merge_reel_metadata(): an atomic jsonb merge that only accepts
--    those keys (null removes one) and can move awaiting_layne -> approved.
--    service_role only; used by /api/stratt/lorretta-handoff and
--    /api/webhooks/lorretta-ack after their own auth checks.
-- =============================================================================

create or replace function public.reel_metadata_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'heygen_video_id', 'heygen_video_url', 'heygen_captioned_video_url', 'heygen_share_url',
    'heygen_thumbnail_url', 'heygen_subtitle_url', 'heygen_rendered_at', 'heygen_render_engine',
    'heygen_spec_code',
    'lorretta_handoff_status', 'lorretta_handoff_at', 'lorretta_sent_at', 'lorretta_video_cut',
    'google_drive_video_url', 'google_drive_folder_url', 'trello_card_url'
  ];
$$;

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
      when 'heygen_render_engine' then value #>> '{}' ~ '^[a-z0-9_-]{1,40}$'
      when 'heygen_spec_code' then value #>> '{}' ~ '^Q-SPEC-[A-Z]{2}-\d{3,}$'
      when 'lorretta_handoff_status' then value #>> '{}' in ('dry_run', 'sending', 'sent', 'failed')
      when 'lorretta_video_cut' then value #>> '{}' in ('captioned', 'clean')
      when 'heygen_rendered_at' then value #>> '{}' ~ '^\d{4}-\d{2}-\d{2}T[0-9:.]+(Z|[+-]\d{2}:?\d{2})$'
      when 'lorretta_handoff_at' then value #>> '{}' ~ '^\d{4}-\d{2}-\d{2}T[0-9:.]+(Z|[+-]\d{2}:?\d{2})$'
      when 'lorretta_sent_at' then value #>> '{}' ~ '^\d{4}-\d{2}-\d{2}T[0-9:.]+(Z|[+-]\d{2}:?\d{2})$'
      else value #>> '{}' ~ '^https://[^\s<>"]+$' and length(value #>> '{}') <= 2000
    end
  ), true)
  from jsonb_each(payload)
  where key = any (public.reel_metadata_keys());
$$;

create or replace function public.enforce_air_gap_recheck()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  metadata_keys constant text[] := public.reel_metadata_keys();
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
      old_copy := old.draft_payload - metadata_keys;
      new_copy := new.draft_payload - metadata_keys;
    else
      old_copy := old.draft_payload;
      new_copy := new.draft_payload;
    end if;

    if jsonb_typeof(new.draft_payload) = 'object' and not public.validate_render_metadata(new.draft_payload) then
      raise exception 'Invalid reel metadata in draft_payload'
        using errcode = '23514',
              hint = 'heygen_*, Drive and Trello URLs must be https; ids alphanumeric; timestamps ISO-8601; lorretta_handoff_status dry_run|sending|sent|failed.';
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

-- -----------------------------------------------------------------------------
-- Atomic metadata merge (service_role only)
-- -----------------------------------------------------------------------------
create or replace function public.merge_reel_metadata(p_task_id uuid, p_patch jsonb, p_approve boolean default false)
returns setof public.task_queue
language plpgsql
security invoker
set search_path = ''
as $$
declare
  bad_keys text[];
  removed text[];
begin
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'p_patch must be a json object' using errcode = '22023';
  end if;

  select array_agg(key) into bad_keys
    from jsonb_object_keys(p_patch) key
   where not key = any (public.reel_metadata_keys());
  if bad_keys is not null then
    raise exception 'merge_reel_metadata only writes reel metadata keys, not: %', array_to_string(bad_keys, ', ')
      using errcode = '22023';
  end if;

  select coalesce(array_agg(key), '{}') into removed from jsonb_each(p_patch) where value = 'null'::jsonb;

  return query
    update public.task_queue
       set draft_payload = (coalesce(draft_payload, '{}'::jsonb) || jsonb_strip_nulls(p_patch)) - removed,
           status = case when p_approve and status = 'awaiting_layne' then 'approved' else status end
     where id = p_task_id
       and jsonb_typeof(coalesce(draft_payload, '{}'::jsonb)) = 'object'
    returning *;
end;
$$;

revoke all on function public.reel_metadata_keys() from public, anon;
grant execute on function public.reel_metadata_keys() to authenticated, service_role;
revoke all on function public.merge_reel_metadata(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.merge_reel_metadata(uuid, jsonb, boolean) to service_role;
