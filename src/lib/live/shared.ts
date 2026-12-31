import { z } from "zod";
import { AUTONOMY_MODES } from "@/lib/agents";
import { MEMORY_CATEGORIES } from "@/lib/memory/shared";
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
  "remember_executive_note",
  "search_stratt_memory",
  "update_agent_profile",
  "update_brand_wiki",
  "manage_pipeline_deal",
  "send_approved_outreach",
  "promote_to_kdp_studio",
  "send_reel_to_lorretta",
  "sync_executive_doc",
] as const;
export type LiveToolName = (typeof LIVE_TOOL_NAMES)[number];

/** Tools executed server-side by POST /api/stratt/voice-tools (service-role writes behind requireOwner). */
export const SERVER_TOOL_NAMES = [
  "remember_executive_note",
  "search_stratt_memory",
  "update_agent_profile",
  "update_brand_wiki",
  "manage_pipeline_deal",
  "send_approved_outreach",
  "promote_to_kdp_studio",
  "send_reel_to_lorretta",
  "sync_executive_doc",
] as const satisfies readonly LiveToolName[];
export type ServerToolName = (typeof SERVER_TOOL_NAMES)[number];

export const isServerTool = (name: string): name is ServerToolName => (SERVER_TOOL_NAMES as readonly string[]).includes(name);

/** Two-step tools answer an unconfirmed call with this instead of writing. */
export type ConfirmationPreview = {
  requires_verbal_confirmation: true;
  confirmation_token: string;
  read_back: string;
  preview: Record<string, unknown>;
};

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
  /** What the Executive Continuity & Roster block preloaded into the locked system instruction. */
  continuity: { agents: number; memories: number; recent_calls: number };
};

const workspaceId = z.enum(Constants.public.Enums.workspace_slug);
/** Live models sometimes send "" for an omitted optional argument. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" || value === null ? undefined : value), schema.optional());
/** Live models occasionally send booleans and numbers as strings. */
const bool = z.preprocess((value) => (value === "true" ? true : value === "false" ? false : value), z.boolean());
const num = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() !== "" ? Number(value.replace(/[$,]/g, "")) : value), schema);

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
  remember_executive_note: z.object({
    content: z.string().trim().min(3).max(2000),
    category: optional(z.enum(MEMORY_CATEGORIES)),
    workspace_id: optional(workspaceId),
    memory_key: optional(z.string().trim().max(80)),
    is_pinned: optional(bool),
  }),
  search_stratt_memory: z.object({
    query: z.string().trim().min(2).max(500),
    workspace_id: optional(workspaceId),
    limit: optional(num(z.number().int().min(1).max(15))),
  }),
  update_agent_profile: z
    .object({
      workspace_id: workspaceId,
      role_type: z.enum(["supervisor", "critic"]),
      custom_name: optional(z.string().trim().max(40)),
      autonomy_mode: optional(z.enum(AUTONOMY_MODES)),
    })
    .refine((args) => args.custom_name !== undefined || args.autonomy_mode !== undefined, {
      message: "Pass custom_name, autonomy_mode, or both.",
    }),
  update_brand_wiki: z.object({
    workspace_id: workspaceId,
    mode: z.enum(["append_section", "replace_snippet"]),
    target_or_heading: z.string().trim().min(2).max(400),
    content_md: z.string().trim().min(3).max(6000),
    confirmed: bool,
    confirmation_token: optional(z.string().max(200)),
  }),
  manage_pipeline_deal: z
    .object({
      workspace_id: workspaceId,
      deal_id_or_search: z.string().trim().min(2).max(200),
      new_stage: optional(z.string().trim().max(60)),
      value_usd: optional(num(z.number().min(0).max(100_000_000))),
      append_note: optional(z.string().trim().min(2).max(1000)),
    })
    .refine((args) => args.new_stage !== undefined || args.value_usd !== undefined || args.append_note !== undefined, {
      message: "Pass new_stage, value_usd, or append_note.",
    }),
  send_approved_outreach: z.object({
    deal_or_agency_search: z.string().trim().min(2).max(200),
    step_number: optional(num(z.union([z.literal(1), z.literal(2), z.literal(3)]))),
    auto_schedule_followups: optional(bool),
    confirmed: bool,
    confirmation_token: optional(z.string().max(200)),
  }),
  promote_to_kdp_studio: z.object({
    task_id_or_title: z.string().trim().min(2).max(300),
  }),
  send_reel_to_lorretta: z.object({
    task_id_or_search: z.string().trim().min(2).max(300),
    prefer_clean_video: optional(bool),
    confirmed: bool,
    confirmation_token: optional(z.string().max(200)),
  }),
  sync_executive_doc: z.object({
    force: optional(bool),
  }),
} satisfies Record<LiveToolName, z.ZodType>;

export const voiceToolRequestSchema = z.object({
  tool: z.enum(SERVER_TOOL_NAMES),
  args: z.unknown().optional(),
});

export type VoiceToolResponse = { output: Record<string, unknown>; summary: string };
