import "server-only";
import type { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { apiError } from "@/lib/api/errors";

type OwnerCheck = { ok: true; userId: string } | { ok: false; response: NextResponse };

/** Gate for /api/stratt/*: the caller must be signed in and listed in stratt_owners. */
export async function requireOwner(): Promise<OwnerCheck> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return { ok: false, response: apiError(401, "unauthorized", "Sign in required.") };
  }

  const { data: isOwner, error: rpcError } = await supabase.rpc("is_stratt_owner");
  if (rpcError) {
    return { ok: false, response: apiError(500, "owner_check_failed", rpcError.message) };
  }
  if (!isOwner) {
    return { ok: false, response: apiError(403, "forbidden", "This account is not in stratt_owners.") };
  }

  return { ok: true, userId: data.user.id };
}
