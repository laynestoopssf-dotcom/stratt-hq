-- =============================================================================
-- STRATT HQ - 003 explicit API role grants
-- This project does not auto-grant new public tables to the API roles, so
-- access is granted explicitly. Row Level Security still decides which rows
-- `authenticated` can touch; `service_role` bypasses RLS for server routes.
-- =============================================================================

grant select, insert, update, delete on
  public.workspaces,
  public.agent_cards,
  public.task_queue,
  public.pipeline_deals,
  public.sla_heartbeats,
  public.dev_handoffs
to authenticated, service_role;

grant select on public.stratt_owners to authenticated;
grant select, insert, update, delete on public.stratt_owners to service_role;

-- TRUNCATE ignores RLS; no API role needs it (nor REFERENCES / TRIGGER).
revoke truncate, references, trigger on
  public.stratt_owners,
  public.workspaces,
  public.agent_cards,
  public.task_queue,
  public.pipeline_deals,
  public.sla_heartbeats,
  public.dev_handoffs
from anon, authenticated, service_role;
