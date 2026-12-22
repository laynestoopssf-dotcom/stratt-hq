-- =============================================================================
-- STRATT HQ - Migration 005: webhook idempotency + Q-SPEC context
--
-- 1. pipeline_deals.external_ref: stable key from inbound webhooks
--    (stripe:<order_id>, cal:<email>, ...). Replays update the same card instead
--    of creating duplicates. NULL for hand-entered deals (NULLs never collide).
-- 2. dev_handoffs.brief + source_task_id: the request Q implements, and the
--    Mission Board task it was dispatched from (if any).
-- =============================================================================

alter table public.pipeline_deals
  add column external_ref text;

alter table public.pipeline_deals
  add constraint pipeline_deals_external_ref_uniq unique (workspace_id, track, external_ref);

alter table public.dev_handoffs
  add column brief text not null default '',
  add column source_task_id uuid references public.task_queue (id) on delete set null;

create index dev_handoffs_source_task_idx on public.dev_handoffs (source_task_id)
  where source_task_id is not null;
