import { betaDefaultValue } from "@/lib/centravity/sequence";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";

export async function moveDealToStage(deal: Pick<Tables<"pipeline_deals">, "id" | "workspace_id" | "value_cents">, stage: string) {
  return getSupabaseBrowserClient()
    .from("pipeline_deals")
    .update({ stage, last_activity_at: new Date().toISOString(), ...betaDefaultValue(deal.workspace_id, stage, deal.value_cents) })
    .eq("id", deal.id)
    .select()
    .single<Tables<"pipeline_deals">>();
}
