import { betaDefaults } from "@/lib/centravity/sequence";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";

export async function moveDealToStage(
  deal: Pick<Tables<"pipeline_deals">, "id" | "workspace_id" | "value_cents" | "metadata">,
  stage: string,
) {
  return getSupabaseBrowserClient()
    .from("pipeline_deals")
    .update({ stage, last_activity_at: new Date().toISOString(), ...betaDefaults(deal.workspace_id, stage, deal) })
    .eq("id", deal.id)
    .select()
    .single<Tables<"pipeline_deals">>();
}
