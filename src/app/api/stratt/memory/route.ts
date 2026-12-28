import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { patchMemory, searchMemory, upsertMemory } from "@/lib/memory/server";
import { memoryPatchSchema, memoryWriteSchema, type MemorySearchResponse } from "@/lib/memory/shared";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { Constants } from "@/types/database";

const searchSchema = z.object({
  q: z.string().trim().min(2).max(500),
  workspace_id: z.enum(Constants.public.Enums.workspace_slug).optional(),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});

const NO_STORE = { "Cache-Control": "no-store" };

/** GET /api/stratt/memory?q=... -> Hybrid Recall Search over standing memory and call digests. */
export async function GET(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = searchSchema.safeParse(params);
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  try {
    const result = await searchMemory(await createSupabaseServerClient(), {
      query: parsed.data.q,
      workspace_id: parsed.data.workspace_id,
      limit: parsed.data.limit ?? 12,
    });
    return NextResponse.json(result satisfies MemorySearchResponse, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

/** POST -> add (or refresh) a standing memory from the Memory drawer; embedded server-side. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = memoryWriteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  try {
    const result = await upsertMemory(createSupabaseAdminClient(), { ...parsed.data, source: "manual_ui" });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (err) {
    return errorResponse(err);
  }
}

/** PATCH -> edit content/scope (re-embeds), pin/unpin, or archive. */
export async function PATCH(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = memoryPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  const { id, ...patch } = parsed.data;
  try {
    return NextResponse.json({ memory: await patchMemory(createSupabaseAdminClient(), id, patch) });
  } catch (err) {
    return errorResponse(err);
  }
}
