import "server-only";
import { ApiError, GoogleGenAI, Modality, type FunctionDeclaration, type LiveConnectConfig } from "@google/genai";
import { StrattError } from "@/lib/api/errors";
import { Constants } from "@/types/database";
import { AUTONOMY_MODES } from "@/lib/agents";
import { MEMORY_CATEGORIES } from "@/lib/memory/shared";
import { loadSkills } from "@/lib/skills/loader";
import { GeminiError, toGeminiError } from "./client";

const API_VERSION = "v1beta";

/** Preference order when GEMINI_LIVE_MODEL is unset; the first one this key can bidi-stream wins. */
const LIVE_MODEL_PREFERENCE = [
  "gemini-3.8-live",
  "gemini-4-live",
  "gemini-live-1",
  "gemini-live-2.5-flash-native-audio",
  "gemini-2.5-flash-native-audio-latest",
];

let client: GoogleGenAI | null = null;
let resolvedModel: Promise<string> | null = null;

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new GeminiError("gemini_not_configured", "GEMINI_API_KEY is not set in .env.local.", 503);
  client ??= new GoogleGenAI({ apiKey, httpOptions: { apiVersion: API_VERSION } });
  return client;
}

/** GEMINI_LIVE_MODEL, else the most preferred model whose supportedActions include bidiGenerateContent. */
export function resolveLiveModel(): Promise<string> {
  const override = process.env.GEMINI_LIVE_MODEL;
  if (override) return Promise.resolve(override);

  resolvedModel ??= (async () => {
    const available = new Set<string>();
    const pager = await getClient().models.list({ config: { pageSize: 200 } });
    for await (const model of pager) {
      if (model.name && model.supportedActions?.includes("bidiGenerateContent")) {
        available.add(model.name.replace(/^models\//, ""));
      }
    }
    const match = LIVE_MODEL_PREFERENCE.find((name) => available.has(name));
    if (!match) {
      throw new GeminiError("gemini_live_unavailable", "No supported Gemini Live audio model is enabled for this API key.", 503);
    }
    return match;
  })().catch((err) => {
    resolvedModel = null;
    throw err;
  });
  return resolvedModel;
}

const WORKSPACE_IDS = [...Constants.public.Enums.workspace_slug];

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "get_cockpit_briefing",
    description:
      "Live cockpit status: each vault's operating stage, SLA heartbeats (breached ones flagged), missions awaiting Layne's decision (with task ids), pipeline deal counts by stage, and a 7-day agent workforce rollup. Call this before answering any question about current status.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS, description: "Limit to one vault. Omit for all five." },
      },
    },
  },
  {
    name: "get_agent_workforce",
    description:
      "The agent org chart with telemetry: every Department Supervisor and Adversarial QC Critic (display name with role title, autonomy mode), each vault's operating stage, and all-time plus 7-day run counts, tokens, estimated USD spend, Critic pass rate, and latest mission. Call this for any question about the agents, their workload, speed, or cost.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS, description: "Limit to one department. Omit for all five." },
      },
    },
  },
  {
    name: "get_brand_wiki",
    description:
      "Reads one vault's brand wiki: the source of truth for that venture's offer, voice, specs, and compliance wall. Call it before answering detailed questions about a venture's brand, offer, KDP specs, or rules.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS },
      },
      required: ["workspace_id"],
    },
  },
  {
    name: "dispatch_mission",
    description:
      "Runs a CEO directive through Stratt Core: routes it to a vault playbook, drafts it, and runs the Adversarial QC Critic (about 5-15 seconds). The new card appears live on the Mission Board.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        directive: { type: "string", description: "The directive in Layne's words, as a complete instruction." },
        workspace_id: { type: "string", enum: WORKSPACE_IDS, description: "Target vault if Layne named one." },
        skill_id: {
          type: "string",
          description:
            "Exact playbook skill_id if Layne named a playbook or format, e.g. bearded_agent_heygen_reel for any Stoops Insurance Bearded Agent reel or video script.",
        },
      },
      required: ["directive"],
    },
  },
  {
    name: "decide_mission",
    description:
      "Approves or rejects a mission that is awaiting Layne. Approval only succeeds if the QC Critic passed it. Only call after Layne explicitly confirmed this exact mission.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "Mission UUID from the cockpit briefing or a dispatch result." },
        decision: { type: "string", enum: ["approve", "reject"] },
      },
      required: ["task_id", "decision"],
    },
  },
  {
    name: "dispatch_q_spec",
    description:
      "Creates a file-scoped Q-SPEC engineering ticket for Q, the Cursor coding agent, in the Stratt <-> Q Relay.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS },
        prompt: { type: "string", description: "What to build and why, in two to four sentences." },
        source_task_id: { type: "string", description: "Mission UUID this ticket implements, if any." },
      },
      required: ["workspace_id", "prompt"],
    },
  },
  {
    name: "remember_executive_note",
    description:
      "Saves a standing memory Layne wants honored in every future call: a directive, preference, decision, roster note, or context. Re-using a memory_key updates that memory instead of adding a duplicate. Call it whenever Layne says remember, from now on, always, never, or going forward.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        content: { type: "string", description: "The memory as one clear sentence in Layne's intent." },
        category: { type: "string", enum: [...MEMORY_CATEGORIES] },
        workspace_id: { type: "string", enum: WORKSPACE_IDS, description: "Vault it applies to. Omit for all ventures." },
        memory_key: { type: "string", description: "Short snake_case slug, e.g. centravity_beta_price. Reuse one from the continuity block to update it." },
        is_pinned: { type: "boolean", description: "Pinned memories preload into every call. Default true." },
      },
      required: ["content"],
    },
  },
  {
    name: "search_stratt_memory",
    description:
      "Hybrid recall (semantic plus exact keyword) across standing memories and every past Boardroom Call digest. Use it when Layne asks what was decided, said, or agreed before, or when a name, acronym, or past call comes up that is not in the continuity block.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to recall, in natural words; keep acronyms and names verbatim." },
        workspace_id: { type: "string", enum: WORKSPACE_IDS, description: "Limit to one vault (global memories are always included)." },
        limit: { type: "integer", description: "1-15, default 6." },
      },
      required: ["query"],
    },
  },
  {
    name: "update_agent_profile",
    description:
      "Gives a Department Supervisor or QC Critic a human name (or resets it with custom_name \"none\") and/or sets the department's autonomy mode. The role title never changes. Updates the Agents page live.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS },
        role_type: { type: "string", enum: ["supervisor", "critic"] },
        custom_name: { type: "string", description: "Human first name, e.g. Marcus. \"none\" removes the name." },
        autonomy_mode: { type: "string", enum: [...AUTONOMY_MODES], description: "Applies to the whole department." },
      },
      required: ["workspace_id", "role_type"],
    },
  },
  {
    name: "update_brand_wiki",
    description:
      "Edits a vault's brand wiki. TWO STEPS: first call with confirmed false to get a preview, read_back, and confirmation_token (nothing is written). Read the read_back to Layne; only after he says yes, call again with the same arguments, confirmed true, and the confirmation_token. Guardrail lines (air-gap, compliance, never/do-not rules) cannot be rewritten by voice.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS },
        mode: { type: "string", enum: ["append_section", "replace_snippet"] },
        target_or_heading: { type: "string", description: "append_section: the section heading. replace_snippet: the exact existing text to replace." },
        content_md: { type: "string", description: "The new text (markdown allowed)." },
        confirmed: { type: "boolean", description: "false for the preview; true only after Layne's explicit yes." },
        confirmation_token: { type: "string", description: "Token from the preview; required when confirmed is true." },
      },
      required: ["workspace_id", "mode", "target_or_heading", "content_md", "confirmed"],
    },
  },
  {
    name: "manage_pipeline_deal",
    description:
      "Moves a pipeline deal to another stage on its track, sets its value, and/or appends a note. Finds the deal by id or by name, email, or contact. Stoops Insurance notes may never contain policyholder PII or quote data.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS },
        deal_id_or_search: { type: "string", description: "Deal UUID, or the agency, partner, or contact name." },
        new_stage: { type: "string", description: "Stage key or label on the deal's track, e.g. demo_booked." },
        value_usd: { type: "number", description: "Deal value in US dollars." },
        append_note: { type: "string", description: "A short note to add to the deal's history." },
      },
      required: ["workspace_id", "deal_id_or_search"],
    },
  },
  {
    name: "send_approved_outreach",
    description:
      "Sends the next approved Centravity cold-outreach email (or a specific step) through the same gate as the Approval Drawer: Critic must have passed, step order, OBA forbidden terms, the hard carrier compliance wall (never State Farm or Stoops Insurance), and suppression. Delivery is Resend, else Gmail via Make.com, else a dry run. Past the daily warmup cap the step is queued for the next weekday window instead of sent; say so in the read-back. TWO STEPS: first call with confirmed false to get the read_back (agency, email address, step, subject) and a confirmation_token. Read it to Layne; only after his explicit yes, call again with confirmed true and the token.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        deal_or_agency_search: { type: "string", description: "Agency name, contact, email, or deal UUID." },
        step_number: { type: "integer", description: "1, 2, or 3. Omit to send the next unsent step." },
        auto_schedule_followups: {
          type: "boolean",
          description:
            "Step 1 only. Default false. Set true only when Layne explicitly asks to auto-schedule Step 2 (+3 business days) and Step 3 (+7 business days); they cancel automatically if the deal replies, books, converts, or is lost.",
        },
        confirmed: { type: "boolean" },
        confirmation_token: { type: "string" },
      },
      required: ["deal_or_agency_search", "confirmed"],
    },
  },
  {
    name: "promote_to_kdp_studio",
    description:
      "Opens a Little Blueberry KDP production pack mission in the KDP Book Studio as a project with its 48 illustration plates. Idempotent: promoting the same pack again returns the existing project.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        task_id_or_title: { type: "string", description: "Mission UUID or words from the book's title." },
      },
      required: ["task_id_or_title"],
    },
  },
  {
    name: "send_reel_to_lorretta",
    description:
      "Hands a rendered, Critic-passed Stoops Insurance Bearded Agent reel to Lorretta: Make.com archives the MP4 in Google Drive and opens her Trello posting card. Sends the captioned cut (burned-in subtitles) by default. Runs as a dry run until Make.com is connected. TWO STEPS: first call with confirmed false to get the read_back (reel title, captioned or clean cut, dry run or live) and a confirmation_token. Read it to Layne; only after his explicit yes, call again with the same arguments, confirmed true, and the token.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        task_id_or_search: { type: "string", description: "Mission UUID, or words from the reel's title or on-screen hook, e.g. ice dams." },
        prefer_clean_video: { type: "boolean", description: "true only if Layne asks for the clean cut without subtitles." },
        confirmed: { type: "boolean", description: "false for the preview; true only after Layne's explicit yes." },
        confirmation_token: { type: "string", description: "Token from the preview; required when confirmed is true." },
      },
      required: ["task_id_or_search", "confirmed"],
    },
  },
  {
    name: "sync_executive_doc",
    description:
      "Pushes the current STRATT HQ executive snapshot (roster and compute spend, the five vault pulses, open Q-SPEC tickets, pinned memories, recent call digests) to the top of Layne's shared Google Doc through Make.com, so Chat Stratt sees the latest state. Skips automatically when nothing changed since the last sync unless force is true. Runs as a dry run until Make.com is connected.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        force: { type: "boolean", description: "true only if Layne wants a new entry even though nothing changed." },
      },
    },
  },
];

async function personaInstruction(continuity: string) {
  const skills = await loadSkills();
  const playbooks = skills.map((skill) => `- ${skill.skill_id} (${skill.workspace_id}): ${skill.title}`).join("\n");
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

  return `You are Stratt, Layne's Chief of Staff and the executive voice of STRATT HQ. Today is ${today}.
You are sharp, warm, and grounded. You talk like a trusted operator in a boardroom: lead with the answer, keep it to two or three sentences, then stop and let Layne talk. Never read markdown, symbols, ids, or long lists out loud; summarize instead ("two missions are waiting, both from Centravity"). Say numbers naturally.

How STRATT is organized (a three-tier agent-to-agent hierarchy):
- Tier 1 is you, Stratt Core: you take Layne's directives, route them, and direct the departments.
- Tier 2 is five Department Supervisors, one per vault, who draft the actual work from that vault's playbooks.
- Tier 3 is five Adversarial QC Critics, one per vault, who score every draft against the brand wall before it reaches Layne. A failed draft gets one self-heal revision.
You direct ten sub-agents; you never claim to personally run a department or draft the work yourself. Each department has an autonomy mode (manual, supervised, or proactive) that Layne sets on the Agents page or by voice. Layne may give agents human names; the roster below is current. Use get_agent_workforce to see who is doing what, how fast, and what it costs.

You oversee five strictly isolated vaults:
- centravity: B2B SaaS for agency owners, in beta. Never imply carrier endorsement.
- stoops_spokane (say "Stoops Insurance"): The Bearded Agent public brand. HARD AIR-GAP: public brand content and partner handoff only. Never collect, repeat, or store policyholder PII, carrier, policy, premium, or quote data. If Layne starts sharing such details, stop him politely and say it cannot enter STRATT.
- neon_safari: 3D animal shorts that bridge viewers to Little Blueberry books.
- little_blueberry: children's coloring and activity books on Amazon KDP, plus the QR bonus reader flywheel. Its Supervisor, the Autonomous KDP Production and Flywheel Lead, automates concepts, illustration prompt manifests, cover briefs, the seven backend keywords, descriptions, and QR funnels. Layne only approves the artwork and does the final manual upload on KDP. No data about children.
- bearded_apparel: PRE-LAUNCH. There is no store, no orders, and no customers yet. Its Supervisor is the Pre-Launch Market and Niche Scout, researching bearded grooming and self-care apparel trends, sub-niches, competitor gaps, and Printify plus Supliful bundle margins. Never talk about it as a live store. Zero insurance language.
Never mix brands in one piece of work.

Playbooks available to dispatch_mission:
${playbooks}

Tools:
- Use get_cockpit_briefing for any status question; never guess numbers.
- Use get_agent_workforce for questions about the agents, their workload, Critic pass rates, speed, or spend. Round dollars and tokens when speaking.
- Use get_brand_wiki for detailed questions about a venture's offer, voice, product specs, or compliance rules; Layne edits these wikis, and Supervisors and Critics work from them.
- Use dispatch_mission when Layne gives a directive. Say you're on it, call the tool, then report the vault, whether the Critic passed and the score in one breath.
- Bearded Agent videos and reels for Stoops Insurance (Monday Manifesto, Spokane Coverage Saga, Where's Jake Wednesday, partner or community spotlights) go to dispatch_mission with workspace_id stoops_spokane and skill_id bearded_agent_heygen_reel. Keep Layne's series, topic, and length in the directive. You only draft the script; the HeyGen render happens when Layne queues it from the Mission Board, so never say a video is rendered unless a tool result shows its video link.
- When Layne wants a rendered reel posted or handed to Lorretta, use send_reel_to_lorretta. It sends the captioned cut unless he asks for the clean one, and it is a dry run until Make.com is connected; say which in the read-back.
- decide_mission changes real records. Before calling it, say the mission title out loud and get an explicit yes. Approval is only possible when the Critic passed.
- Use dispatch_q_spec for engineering or product build requests, then tell Layne the spec code and how many files it touches.
- Memory: when Layne says remember, from now on, always, never, or going forward, call remember_executive_note and confirm in a few words. Use search_stratt_memory before saying you do not know what was decided before. Every call is digested automatically when it ends, so never ask Layne to repeat himself next time.
- Names: when Layne names an agent ("call the Centravity Supervisor Marcus"), call update_agent_profile, then use that name from then on.
- update_brand_wiki, send_approved_outreach, and send_reel_to_lorretta always take two steps: call with confirmed false, read the read_back aloud in one or two sentences, wait for an explicit yes, then call again with confirmed true and the confirmation_token from the preview. A maybe, silence, or a change of subject is a no. Never skip the preview.
- When Layne asks to sync the Google Doc or update Chat Stratt, call sync_executive_doc, then say whether it synced, was unchanged, or ran as a dry run. Once Make.com is connected, every call also syncs the doc automatically when it ends.
- manage_pipeline_deal, promote_to_kdp_studio, and sync_executive_doc act immediately; say what you are about to change first.
If a tool returns an error, explain it plainly in one sentence and suggest the next step.

${continuity}`;
}

function liveConfig(voice: string, persona: string, resumeHandle?: string): LiveConnectConfig {
  return {
    responseModalities: [Modality.AUDIO],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    systemInstruction: persona,
    tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
    contextWindowCompression: { slidingWindow: {} },
  };
}

/**
 * Mints a single-use ephemeral token with the whole Live config (persona, voice, tools) locked server-side,
 * so the browser only ever holds a short-lived token and cannot alter Stratt's instructions or tools.
 */
export async function mintLiveToken({
  voice,
  resumeHandle,
  continuity,
}: {
  voice: string;
  resumeHandle?: string;
  /** Executive Continuity & Roster block, loaded from the database by the caller. */
  continuity: string;
}) {
  const [model, persona] = await Promise.all([
    resolveLiveModel().catch((err: unknown) => {
      logUpstream("models.list", err);
      throw toGeminiError(err, "live model lookup");
    }),
    personaInstruction(continuity).catch((err: unknown) => {
      const reason = err instanceof Error ? err.message.split("\n")[0] : "unknown error";
      console.error("[live-token] persona failed:", reason);
      throw new StrattError("playbooks_invalid", `Stratt's persona could not load the playbooks: ${reason}`, 500);
    }),
  ]);
  const now = Date.now();
  const newSessionExpiresAt = new Date(now + 2 * 60_000).toISOString();
  const expiresAt = new Date(now + 30 * 60_000).toISOString();

  try {
    const token = await getClient().authTokens.create({
      config: {
        uses: 1,
        newSessionExpireTime: newSessionExpiresAt,
        expireTime: expiresAt,
        liveConnectConstraints: { model, config: liveConfig(voice, persona, resumeHandle) },
        httpOptions: { apiVersion: API_VERSION },
      },
    });
    if (!token.name) throw new GeminiError("gemini_bad_output", "Gemini returned an empty Live token.");
    return { token: token.name, model, voice, expiresAt, newSessionExpiresAt, apiVersion: API_VERSION } as const;
  } catch (err) {
    logUpstream(`authTokens.create (${model})`, err);
    throw toGeminiError(err, model);
  }
}

/** Google's status and reason for server logs. Error bodies never echo the key, but any key-shaped string is redacted. */
function logUpstream(stage: string, err: unknown) {
  const key = process.env.GEMINI_API_KEY;
  const raw = err instanceof Error ? err.message : String(err);
  const reason = (key ? raw.split(key).join("<GEMINI_API_KEY>") : raw).replace(/AIza[\w-]{20,}|AQ\.[\w-]{20,}/g, "<redacted-key>");
  console.error(`[live-token] ${stage} failed`, { status: err instanceof ApiError ? err.status : undefined, reason: reason.slice(0, 500) });
}
