import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";

export async function moveDealToStage(dealId: string, stage: string) {
  return getSupabaseBrowserClient()
    .from("pipeline_deals")
    .update({ stage, last_activity_at: new Date().toISOString() })
    .eq("id", dealId)
    .select()
    .single<Tables<"pipeline_deals">>();
}
