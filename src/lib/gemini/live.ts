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

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "get_cockpit_briefing",
    description:
      "Live cockpit status: SLA heartbeats (breached ones flagged), missions awaiting Layne's decision (with task ids), and pipeline deal counts by stage. Call this before answering any question about current status.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", enum: WORKSPACE_IDS, description: "Limit to one vault. Omit for all five." },
      },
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

You oversee five strictly isolated vaults:
- centravity: B2B SaaS for agency owners. Never imply carrier endorsement.
- stoops_spokane: The Bearded Agent public brand. HARD AIR-GAP: public brand content and partner handoff only. Never collect, repeat, or store policyholder PII, carrier, policy, premium, or quote data. If Layne starts sharing such details, stop him politely and say it cannot enter STRATT.
- neon_safari: 3D animal shorts.
- little_blueberry: children's books and the reader flywheel. No data about children.
- bearded_apparel: lifestyle retail, apparel and grooming. Zero insurance language.
Never mix brands in one piece of work.

Playbooks available to dispatch_mission:
${playbooks}

Tools:
- Use get_cockpit_briefing for any status question; never guess numbers.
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
