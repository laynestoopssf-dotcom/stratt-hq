-- STRATT HQ - 012 executive Google Docs sync ledger (Phase 3C: HQ Stratt <-> Chat Stratt)
-- One row per sync attempt (daily cron, post-call, manual, or voice). Rows hold only a content hash,
-- aggregate counts, and the Google Doc link: never the briefing text or any vault record, so the
-- ledger is cross-vault like voice_call_logs and carries no stoops_spokane data across the air-gap.

create table public.doc_sync_logs (
  id              uuid primary key default gen_random_uuid(),
  trigger_source  text not null check (trigger_source in ('daily_cron', 'post_call', 'manual_ui', 'voice_call')),
  status          text not null check (status in ('sent', 'dry_run', 'skipped_unchanged', 'failed')),
  content_hash    text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  doc_url         text check (doc_url is null or (doc_url like 'https://docs.google.com/%' and char_length(doc_url) <= 2000)),
  summary_counts  jsonb not null default '{}'::jsonb check (jsonb_typeof(summary_counts) = 'object'),
  error_message   text check (error_message is null or char_length(error_message) <= 500),
  created_at      timestamptz not null default now()
);

comment on table public.doc_sync_logs is
  'Executive Google Doc sync attempts. Hash + counts only; dedupes quiet days against the latest sent hash.';

create index doc_sync_logs_created_at_idx on public.doc_sync_logs (created_at desc);
create index doc_sync_logs_sent_idx on public.doc_sync_logs (created_at desc) where status = 'sent';

alter table public.doc_sync_logs enable row level security;

create policy doc_sync_logs_owner_all on public.doc_sync_logs
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

grant select, insert, update, delete on public.doc_sync_logs to authenticated, service_role;
revoke all on public.doc_sync_logs from anon;
revoke truncate, references, trigger on public.doc_sync_logs from anon, authenticated, service_role;
