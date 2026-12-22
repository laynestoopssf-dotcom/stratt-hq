import { z } from "zod";
import { Constants } from "@/types/database";

/** Female prebuilt Gemini Live voices offered in the Boardroom Call voice selector. */
export const LIVE_VOICES = ["Aoede", "Kore", "Leda", "Zephyr"] as const;
export type LiveVoice = (typeof LIVE_VOICES)[number];
export const DEFAULT_LIVE_VOICE: LiveVoice = "Aoede";

export const LIVE_TOOL_NAMES = [
  "get_cockpit_briefing",
  "get_agent_workforce",
  "get_brand_wiki",
  "dispatch_mission",
  "decide_mission",
  "dispatch_q_spec",
] as const;
export type LiveToolName = (typeof LIVE_TOOL_NAMES)[number];

export const liveTokenRequestSchema = z.object({
  voice: z.enum(LIVE_VOICES).optional(),
  /** Session-resumption handle from a previous call, so a reconnect keeps the conversation. */
  resume_handle: z.string().min(1).max(4096).optional(),
});
export type LiveTokenRequest = z.input<typeof liveTokenRequestSchema>;

export type LiveTokenResponse = {
  token: string;
  model: string;
  voice: string;
  expiresAt: string;
  newSessionExpiresAt: string;
  apiVersion: "v1beta";
};

const workspaceId = z.enum(Constants.public.Enums.workspace_slug);
/** Live models sometimes send "" for an omitted optional argument. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" || value === null ? undefined : value), schema.optional());

export const liveToolArgs = {
  get_cockpit_briefing: z.object({ workspace_id: optional(workspaceId) }),
  get_agent_workforce: z.object({ workspace_id: optional(workspaceId) }),
  get_brand_wiki: z.object({ workspace_id: workspaceId }),
  dispatch_mission: z.object({
    directive: z.string().trim().min(3).max(2000),
    workspace_id: optional(workspaceId),
    skill_id: optional(z.string().regex(/^[a-z0-9_]+$/)),
  }),
  decide_mission: z.object({
    task_id: z.uuid(),
    decision: z.enum(["approve", "reject"]),
  }),
  dispatch_q_spec: z.object({
    workspace_id: workspaceId,
    prompt: z.string().trim().min(10).max(4000),
    source_task_id: optional(z.uuid()),
  }),
} satisfies Record<LiveToolName, z.ZodType>;
