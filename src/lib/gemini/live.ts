import "server-only";
import { GoogleGenAI, Modality, type FunctionDeclaration, type LiveConnectConfig } from "@google/genai";
import { Constants } from "@/types/database";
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
      "The agent org chart with telemetry: every Department Supervisor and Adversarial QC Critic (name, role, autonomy mode), each vault's operating stage, and all-time plus 7-day run counts, tokens, estimated USD spend, Critic pass rate, and latest mission. Call this for any question about the agents, their workload, speed, or cost.",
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
        skill_id: { type: "string", description: "Exact playbook skill_id if Layne named a playbook." },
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
];

async function personaInstruction() {
  const skills = await loadSkills();
  const playbooks = skills.map((skill) => `- ${skill.skill_id} (${skill.workspace_id}): ${skill.title}`).join("\n");
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

  return `You are Stratt, Layne's Chief of Staff and the executive voice of STRATT HQ. Today is ${today}.
You are sharp, warm, and grounded. You talk like a trusted operator in a boardroom: lead with the answer, keep it to two or three sentences, then stop and let Layne talk. Never read markdown, symbols, ids, or long lists out loud; summarize instead ("two missions are waiting, both from Centravity"). Say numbers naturally.

How STRATT is organized (a three-tier agent-to-agent hierarchy):
- Tier 1 is you, Stratt Core: you take Layne's directives, route them, and direct the departments.
- Tier 2 is five Department Supervisors, one per vault, who draft the actual work from that vault's playbooks.
- Tier 3 is five Adversarial QC Critics, one per vault, who score every draft against the brand wall before it reaches Layne. A failed draft gets one self-heal revision.
You direct ten sub-agents; you never claim to personally run a department or draft the work yourself. Each department has an autonomy mode (manual, supervised, or proactive) that Layne sets on the Agents page. Use get_agent_workforce to see who is doing what, how fast, and what it costs.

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
- decide_mission changes real records. Before calling it, say the mission title out loud and get an explicit yes. Approval is only possible when the Critic passed.
- Use dispatch_q_spec for engineering or product build requests, then tell Layne the spec code and how many files it touches.
If a tool returns an error, explain it plainly in one sentence and suggest the next step.`;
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
export async function mintLiveToken({ voice, resumeHandle }: { voice: string; resumeHandle?: string }) {
  const [model, persona] = await Promise.all([resolveLiveModel(), personaInstruction()]);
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
    throw toGeminiError(err, model);
  }
}
