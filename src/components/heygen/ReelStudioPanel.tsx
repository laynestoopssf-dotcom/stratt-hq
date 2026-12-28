"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Clapperboard,
  ClipboardCopy,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  Send,
  Sparkles,
  Video,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { HANDOFF_COLORS } from "@/components/relay/HandoffCard";
import { useToast } from "@/components/ui/Toast";
import { HEYGEN_DEFAULT_LOOK, HEYGEN_RENDER_DEFAULTS, HEYGEN_VOICE } from "@/lib/heygen/config";
import {
  SERIES_FORMATS,
  buildSocialPacket,
  buildStudioPacket,
  parseReelDraft,
  renderMetadata,
} from "@/lib/heygen/reel";
import type { QueueRenderResult } from "@/lib/heygen/render";
import { buildRenderCommand } from "@/lib/qRelay";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { humanize } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

type Handoff = Tables<"dev_handoffs">;

const STOOPS_GOLD = "#f59e0b";
const EMERALD = "#10b981";

/** Ticket for this mission, kept live so Q's in_progress / merged updates show without a refresh. */
function useRenderTicket(taskId: string) {
  const [ticket, setTicket] = useState<Handoff | null>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    let cancelled = false;
    supabase
      .from("dev_handoffs")
      .select("*")
      .eq("source_task_id", taskId)
      .eq("handoff_kind", "heygen_render")
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setTicket(data);
      });

    const channel = supabase
      .channel(`render-ticket-${taskId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dev_handoffs", filter: `source_task_id=eq.${taskId}` },
        (payload) => {
          const row = payload.new as Partial<Handoff>;
          if (row?.handoff_kind === "heygen_render") setTicket(row as Handoff);
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [taskId]);

  return [ticket, setTicket] as const;
}

/**
 * Writes text that is only known after a request. Safari drops clipboard writes made after an await,
 * so the ClipboardItem is handed a pending blob while the tap's user activation is still live.
 */
async function copyDeferred(text: Promise<string | null>) {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const blob = text.then((value) => {
      if (value === null) throw new Error("nothing to copy");
      return new Blob([value], { type: "text/plain" });
    });
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    return;
  }
  const value = await text;
  if (value !== null) await navigator.clipboard.writeText(value);
}

type ReelStudioPanelProps = { task: Tables<"task_queue">; dirty: boolean };

/** ApprovalDrawer panel for Stoops Insurance Bearded Agent reels: Studio paste, Lorretta hand-off, and the Q MCP render. */
export function ReelStudioPanel({ task, dirty }: ReelStudioPanelProps) {
  const toast = useToast();
  const [ticket, setTicket] = useRenderTicket(task.id);
  const [queueing, setQueueing] = useState(false);
  const [stale, setStale] = useState(false);

  const draft = parseReelDraft(task.draft_payload);
  const render = renderMetadata(task.draft_payload);
  const videoLink = render.shareUrl ?? render.videoUrl;
  const unlocked = task.critic_passed && task.status !== "failed" && !dirty;

  async function copy(text: string, title: string, body?: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ kind: "info", title, body });
    } catch {
      toast({ kind: "error", title: "Clipboard blocked", body: "Allow clipboard access for this site and retry." });
    }
  }

  function queueRender() {
    setQueueing(true);
    const request = callStratt<QueueRenderResult>("/api/stratt/heygen-render", { task_id: task.id });
    const copied = copyDeferred(request.then((result) => (result.ok ? buildRenderCommand(result.data.handoff) : null))).then(
      () => true,
      () => false,
    );

    void Promise.all([request, copied]).then(([result, didCopy]) => {
      setQueueing(false);
      if (!result.ok) {
        toast({ kind: "error", title: strattErrorTitle(result.code, "Render ticket failed"), body: result.message });
        return;
      }
      const { handoff, created, refreshed, stale: isStale } = result.data;
      setTicket(handoff);
      setStale(isStale);
      toast({
        kind: isStale ? "error" : "success",
        title: created
          ? `${handoff.spec_code} queued for Q`
          : refreshed
            ? `${handoff.spec_code} refreshed with the approved script`
            : `${handoff.spec_code} already queued`,
        body: didCopy
          ? "Cursor Render Command copied. Paste it into Cursor to render with your HeyGen credits."
          : "Ticket ready. Tap Copy Render Command to copy the Cursor prompt.",
      });
    });
  }

  if (!draft) {
    return (
      <section className="rounded-lg border border-line bg-panel-raised/50 p-3 text-[11px] text-ink-dim">
        <div className="mb-1 flex items-center gap-2 text-sm font-medium text-ink">
          <Clapperboard className="h-4 w-4" style={{ color: STOOPS_GOLD }} />
          Bearded Agent HeyGen Reel
        </div>
        The draft is missing reel fields, so the Studio packet and render are unavailable until the Supervisor redrafts it.
      </section>
    );
  }

  const format = SERIES_FORMATS[draft.series_format];
  const button =
    "flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition disabled:opacity-40 sm:w-auto md:min-h-0";

  return (
    <section className="space-y-3 rounded-lg border p-3" style={{ borderColor: `${STOOPS_GOLD}55`, backgroundColor: `${STOOPS_GOLD}0d` }}>
      <div className="flex flex-wrap items-center gap-2">
        <Clapperboard className="h-4 w-4" style={{ color: STOOPS_GOLD }} />
        <span className="text-sm font-medium text-ink">Bearded Agent HeyGen Reel</span>
        <Badge color={STOOPS_GOLD}>{format.label}</Badge>
        <Badge color="#8b98b0">{draft.target_duration_seconds}s</Badge>
        <Badge color="#8b98b0">9:16 1080p</Badge>
      </div>

      {videoLink && (
        <div className="space-y-2 rounded-md border p-3" style={{ borderColor: `${EMERALD}66`, backgroundColor: `${EMERALD}12` }}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge color={EMERALD} solid>
              <Video className="h-3 w-3" /> Video Ready
            </Badge>
            {render.videoId && <span className="font-mono text-[10px] text-ink-faint">{render.videoId}</span>}
            {render.specCode && <span className="font-mono text-[10px] text-ink-faint">{render.specCode}</span>}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <a
              href={videoLink}
              target="_blank"
              rel="noopener noreferrer"
              className={`${button} border border-signal-emerald/50 text-signal-emerald hover:bg-signal-emerald/10`}
            >
              <ExternalLink className="h-3.5 w-3.5" /> Watch video
            </a>
            {render.videoUrl && (
              <a
                href={render.videoUrl}
                target="_blank"
                rel="noopener noreferrer"
                download
                className={`${button} border border-line text-ink-dim hover:text-ink`}
              >
                <Download className="h-3.5 w-3.5" /> Download MP4
              </a>
            )}
            <button
              type="button"
              onClick={() => copy(buildSocialPacket(draft, render), "Lorretta handoff copied", "Video link + caption + hashtags.")}
              className={`${button} bg-signal-emerald text-obsidian hover:bg-signal-emerald/90`}
            >
              <ClipboardCopy className="h-3.5 w-3.5" /> Copy Lorretta Handoff (Video + Caption)
            </button>
          </div>
        </div>
      )}

      {!unlocked ? (
        <p className="flex items-start gap-2 text-[11px] text-ink-dim">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" />
          {dirty
            ? "Save your edits so the Critic can re-check them before copying or rendering."
            : "The Studio packet and HeyGen render unlock once the Stoops Insurance QC Critic passes this reel."}
        </p>
      ) : (
        <>
          <div className="space-y-2 rounded-md border border-line bg-obsidian/40 p-3">
            <div className="flex items-center gap-2 text-xs font-medium text-ink">
              <Sparkles className="h-3.5 w-3.5" style={{ color: STOOPS_GOLD }} />
              Option A: HeyGen Studio
              <span className="font-normal text-ink-faint">$0 web paste</span>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <button
                type="button"
                onClick={() => copy(buildStudioPacket(draft), "HeyGen Studio packet copied", "Script, framing, and cutaways.")}
                className={`${button} text-obsidian hover:opacity-90`}
                style={{ backgroundColor: STOOPS_GOLD }}
              >
                <ClipboardCopy className="h-3.5 w-3.5" /> Copy HeyGen Studio Packet
              </button>
              <button
                type="button"
                onClick={() =>
                  copy(
                    buildSocialPacket(draft, render),
                    "Lorretta social packet copied",
                    videoLink ? "Includes the rendered video link." : "Video link fills in after the render.",
                  )
                }
                className={`${button} border border-line text-ink-dim hover:text-ink`}
              >
                <ClipboardCopy className="h-3.5 w-3.5" /> Copy Lorretta Social Packet
              </button>
            </div>
          </div>

          <div className="space-y-2 rounded-md border border-signal-cyan/30 bg-signal-cyan/5 p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-ink">
              <Send className="h-3.5 w-3.5 text-signal-cyan" />
              Option B: Queue HeyGen Render
              <span className="font-normal text-ink-faint">Q renders in Cursor via the HeyGen OAuth MCP</span>
            </div>
            <p className="text-[11px] text-ink-faint">
              {HEYGEN_DEFAULT_LOOK.name} · {HEYGEN_VOICE.name} voice · {HEYGEN_RENDER_DEFAULTS.engine_label} ·{" "}
              {HEYGEN_RENDER_DEFAULTS.aspect_ratio} {HEYGEN_RENDER_DEFAULTS.dimensions}. Queuing is free; credits are spent only
              when you run the command in Cursor.
            </p>
            {ticket && (
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-sm font-semibold text-signal-cyan">{ticket.spec_code}</code>
                <Badge color={HANDOFF_COLORS[ticket.status]}>{humanize(ticket.status)}</Badge>
              </div>
            )}
            {stale && (
              <p className="flex items-start gap-1.5 text-[11px] text-signal-gold">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                This ticket already left the queue with an earlier script. Review it in the Q Relay drawer before rendering again.
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <button
                type="button"
                disabled={queueing}
                onClick={queueRender}
                className={`${button} bg-signal-cyan text-obsidian hover:bg-signal-cyan/90`}
              >
                {queueing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                {queueing ? "Queuing render ticket..." : "Queue HeyGen Render (Q MCP)"}
              </button>
              {ticket && (
                <button
                  type="button"
                  onClick={() => copy(buildRenderCommand(ticket), "Cursor Render Command copied", ticket.spec_code)}
                  className={`${button} border border-signal-cyan/40 text-signal-cyan hover:bg-signal-cyan/10`}
                >
                  <ClipboardCopy className="h-3.5 w-3.5" /> Copy Render Command
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
