import { callStratt } from "@/lib/stratt/api";
import type { Tables } from "@/types/database";

type StageMove = { deal: Tables<"pipeline_deals">; outreach_steps_suppressed: number[] };

/** Server-side so a Centravity move off cold outreach cancels unsent steps in the same request. */
export async function moveDealToStage(deal: Pick<Tables<"pipeline_deals">, "id">, stage: string) {
  const result = await callStratt<StageMove>("/api/stratt/deal-stage", { deal_id: deal.id, stage });
  return result.ok
    ? { data: result.data.deal, suppressed: result.data.outreach_steps_suppressed, error: null }
    : { data: null, suppressed: [], error: { message: result.message } };
}
