-- =============================================================================
-- STRATT HQ - Phase 2F: persistent Boardroom Call memory + hybrid recall
--   * pgvector (extensions schema) for 768-dim Gemini embeddings.
--   * agent_cards.role_title: immutable functional title. `name` keeps its meaning as the display name:
--     it equals role_title until Layne gives the agent a human name ("Marcus").
--   * stratt_memories: standing directives, preferences, decisions, roster notes (global or per vault).
--   * voice_call_logs: one digest per Boardroom Call session (upserted on session_key).
--   * search_stratt_memory(): Reciprocal Rank Fusion over cosine similarity + full-text rank.
--   * agent_runs: 'call_digest' ledger run type.
-- =============================================================================

create extension if not exists vector with schema extensions;

-- -----------------------------------------------------------------------------
-- agent_cards: immutable role titles, custom display names
-- -----------------------------------------------------------------------------
alter table public.agent_cards add column role_title text;

update public.agent_cards
   set role_title = case
     when role = 'critic' then regexp_replace(name, '^Adversarial QC Critic - (.+)$', '\1 QC Critic')
     else name
   end;

-- Unnamed agents display their role title; the old critic display names become the new role titles.
update public.agent_cards set name = role_title where role = 'critic';

alter table public.agent_cards
  alter column role_title set not null,
  add constraint agent_cards_role_title_len check (char_length(role_title) between 1 and 120),
  add constraint agent_cards_name_len check (char_length(btrim(name)) between 1 and 120);

create or replace function public.protect_agent_role_title()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role_title is distinct from old.role_title then
    raise exception 'agent_cards.role_title is immutable (%).', old.role_title using errcode = 'check_violation';
  end if;
  new.name := coalesce(nullif(btrim(new.name), ''), new.role_title);
  return new;
end;
$$;

create trigger agent_cards_protect_role_title
  before update on public.agent_cards
  for each row execute function public.protect_agent_role_title();

-- -----------------------------------------------------------------------------
-- stratt_memories
-- -----------------------------------------------------------------------------
create table public.stratt_memories (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  public.workspace_slug references public.workspaces (id) on delete cascade,
  category      text not null default 'directive'
    check (category in ('directive', 'preference', 'decision', 'roster', 'context')),
  memory_key    text check (memory_key is null or memory_key ~ '^[a-z0-9][a-z0-9_.-]{0,79}$'),
  content       text not null check (char_length(btrim(content)) between 1 and 2000),
  is_pinned     boolean not null default true,
  is_active     boolean not null default true,
  source        text not null default 'voice_call' check (source in ('voice_call', 'manual_ui', 'call_digest')),
  embedding     extensions.vector(768),
  fts           tsvector generated always as (
    to_tsvector('english', coalesce(memory_key, '') || ' ' || content)
  ) stored,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on column public.stratt_memories.workspace_id is 'Null = cross-venture (holding company) memory.';

-- One active row per (vault or global, memory_key). Enum-to-text casts are not immutable, so the
-- coalesce(workspace_id::text, 'global') key is expressed as two partial indexes.
create unique index stratt_memories_active_key_uniq
  on public.stratt_memories (workspace_id, memory_key)
  where memory_key is not null and is_active = true and workspace_id is not null;
create unique index stratt_memories_active_global_key_uniq
  on public.stratt_memories (memory_key)
  where memory_key is not null and is_active = true and workspace_id is null;
create index stratt_memories_embedding_hnsw
  on public.stratt_memories using hnsw (embedding extensions.vector_cosine_ops);
create index stratt_memories_fts_gin on public.stratt_memories using gin (fts);
create index stratt_memories_active_idx on public.stratt_memories (is_pinned desc, updated_at desc) where is_active;

create trigger stratt_memories_set_updated_at
  before update on public.stratt_memories
  for each row execute function public.set_updated_at();

alter table public.stratt_memories enable row level security;

create policy stratt_memories_owner_all on public.stratt_memories
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

grant select, insert, update, delete on public.stratt_memories to authenticated, service_role;
revoke all on public.stratt_memories from anon;
revoke truncate, references, trigger on public.stratt_memories from anon, authenticated, service_role;

alter table public.stratt_memories replica identity full;
alter publication supabase_realtime add table public.stratt_memories;

-- -----------------------------------------------------------------------------
-- voice_call_logs
-- -----------------------------------------------------------------------------
create table public.voice_call_logs (
  id                  uuid primary key default gen_random_uuid(),
  session_key         text not null unique check (session_key ~ '^[A-Za-z0-9_-]{8,80}$'),
  voice_name          text,
  started_at          timestamptz not null default now(),
  ended_at            timestamptz,
  duration_seconds    integer not null default 0 check (duration_seconds >= 0),
  workspaces_touched  public.workspace_slug[] not null default '{}',
  tool_actions        jsonb not null default '[]'::jsonb check (jsonb_typeof(tool_actions) = 'array'),
  summary_bullets     jsonb not null default '[]'::jsonb check (jsonb_typeof(summary_bullets) = 'array'),
  decisions           jsonb not null default '[]'::jsonb check (jsonb_typeof(decisions) = 'array'),
  follow_ups          jsonb not null default '[]'::jsonb check (jsonb_typeof(follow_ups) = 'array'),
  summary_text        text not null default '',
  transcript_excerpt  text check (transcript_excerpt is null or char_length(transcript_excerpt) <= 24000),
  embedding           extensions.vector(768),
  fts                 tsvector generated always as (
    to_tsvector('english', summary_text || ' ' || coalesce(transcript_excerpt, ''))
  ) stored,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index voice_call_logs_started_at_idx on public.voice_call_logs (started_at desc);
create index voice_call_logs_embedding_hnsw
  on public.voice_call_logs using hnsw (embedding extensions.vector_cosine_ops);
create index voice_call_logs_fts_gin on public.voice_call_logs using gin (fts);

create trigger voice_call_logs_set_updated_at
  before update on public.voice_call_logs
  for each row execute function public.set_updated_at();

alter table public.voice_call_logs enable row level security;

create policy voice_call_logs_owner_all on public.voice_call_logs
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

grant select, insert, update, delete on public.voice_call_logs to authenticated, service_role;
revoke all on public.voice_call_logs from anon;
revoke truncate, references, trigger on public.voice_call_logs from anon, authenticated, service_role;

alter table public.voice_call_logs replica identity full;
alter publication supabase_realtime add table public.voice_call_logs;

-- -----------------------------------------------------------------------------
-- Hybrid recall: Reciprocal Rank Fusion (k = 60) of semantic + full-text ranks.
-- Without an embedding, an ILIKE substring pass stands in for the semantic list.
-- -----------------------------------------------------------------------------
create or replace function public.search_stratt_memory(
  query_text       text,
  query_embedding  extensions.vector(768) default null,
  filter_workspace public.workspace_slug default null,
  match_count      integer default 8
)
returns table (
  source_type       text,
  record_id         uuid,
  workspace_id      public.workspace_slug,
  title_or_category text,
  snippet           text,
  created_at        timestamptz,
  rrf_score         double precision,
  semantic_rank     integer,
  keyword_rank      integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select
      websearch_to_tsquery('english', coalesce(query_text, '')) as tsq,
      '%' || replace(replace(replace(btrim(coalesce(query_text, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern,
      least(greatest(coalesce(match_count, 8), 1), 50) as k
  ),
  docs as (
    select 'memory'::text as source_type, m.id as record_id, m.workspace_id,
           m.category as title_or_category, m.content as body, m.created_at, m.embedding, m.fts
      from public.stratt_memories m
     where (select public.is_stratt_owner())
       and m.is_active
       and (filter_workspace is null or m.workspace_id is null or m.workspace_id = filter_workspace)
    union all
    select 'call_log'::text, c.id, c.workspaces_touched[1],
           'Call ' || to_char(c.started_at at time zone 'America/Los_Angeles', 'Mon DD, YYYY HH12:MI AM'),
           c.summary_text, c.started_at, c.embedding, c.fts
      from public.voice_call_logs c
     where (select public.is_stratt_owner())
       and (filter_workspace is null or filter_workspace = any (c.workspaces_touched))
  ),
  semantic as (
    select d.source_type, d.record_id,
           row_number() over (order by d.embedding operator(extensions.<=>) query_embedding) as rnk
      from docs d
     where query_embedding is not null and d.embedding is not null
     order by d.embedding operator(extensions.<=>) query_embedding
     limit (select k * 4 from params)
  ),
  substring_match as (
    select d.source_type, d.record_id, row_number() over (order by d.created_at desc) as rnk
      from docs d, params p
     where query_embedding is null
       and btrim(coalesce(query_text, '')) <> ''
       and d.body ilike p.pattern
     limit (select k * 4 from params)
  ),
  keyword as (
    select d.source_type, d.record_id,
           row_number() over (order by ts_rank_cd(d.fts, p.tsq) desc, d.created_at desc) as rnk
      from docs d, params p
     where d.fts @@ p.tsq
     order by ts_rank_cd(d.fts, p.tsq) desc, d.created_at desc
     limit (select k * 4 from params)
  ),
  vector_side as (
    select * from semantic
    union all
    select * from substring_match
  ),
  fused as (
    select coalesce(v.source_type, w.source_type) as source_type,
           coalesce(v.record_id, w.record_id) as record_id,
           coalesce(1.0 / (60 + v.rnk), 0) + coalesce(1.0 / (60 + w.rnk), 0) as score,
           v.rnk as v_rnk,
           w.rnk as w_rnk
      from vector_side v
      full outer join keyword w on w.source_type = v.source_type and w.record_id = v.record_id
  )
  select d.source_type, d.record_id, d.workspace_id, d.title_or_category,
         left(d.body, 400), d.created_at, f.score::double precision, f.v_rnk::integer, f.w_rnk::integer
    from fused f
    join docs d on d.source_type = f.source_type and d.record_id = f.record_id
   order by f.score desc, d.created_at desc
   limit (select k from params);
$$;

revoke execute on function public.search_stratt_memory(text, extensions.vector, public.workspace_slug, integer) from public, anon;
grant execute on function public.search_stratt_memory(text, extensions.vector, public.workspace_slug, integer) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Ledger: call digest summarization runs
-- -----------------------------------------------------------------------------
alter table public.agent_runs drop constraint agent_runs_run_type_check;
alter table public.agent_runs add constraint agent_runs_run_type_check
  check (run_type in ('routing', 'drafting', 'revision', 'critic', 'q_spec', 'live_voice', 'image_generation', 'call_digest'));
