"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  Send,
  Sparkles,
  SquareKanban,
  Video,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { HANDOFF_COLORS } from "@/components/relay/HandoffCard";
import { useToast } from "@/components/ui/Toast";
import { DEFAULT_RENDER_CONFIG, ENGINE_LABELS, HEYGEN_RENDER_DEFAULTS, type HeyGenRenderConfig } from "@/lib/heygen/config";
import { lorrettaMetadata, type LorrettaConfig, type LorrettaHandoffResult } from "@/lib/heygen/lorretta";
import {
  SERIES_FORMATS,
  buildSocialPacket,
  buildStudioPacket,
  handoffVideo,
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
const SENDABLE = new Set(["awaiting_layne", "approved"]);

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

/** Server-resolved avatar/voice/engine (HEYGEN_DEFAULT_* env overrides apply there) and Make.com wiring. */
function useReelConfig() {
  const [render, setRender] = useState<HeyGenRenderConfig>(DEFAULT_RENDER_CONFIG);
  const [lorretta, setLorretta] = useState<LorrettaConfig | null>(null);

  useEffect(() => {
    let cancelled = false;
    void callStratt<HeyGenRenderConfig>("/api/stratt/heygen-render").then((result) => {
      if (!cancelled && result.ok) setRender(result.data);
    });
    void callStratt<LorrettaConfig>("/api/stratt/lorretta-handoff").then((result) => {
      if (!cancelled && result.ok) setLorretta(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { render, lorretta };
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

const formatWhen = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

type ReelStudioPanelProps = { task: Tables<"task_queue">; dirty: boolean };

/** ApprovalDrawer panel for Stoops Insurance Bearded Agent reels: Studio paste, Q MCP render, and the Lorretta handoff. */
export function ReelStudioPanel({ task, dirty }: ReelStudioPanelProps) {
  const toast = useToast();
  const [ticket, setTicket] = useRenderTicket(task.id);
  const { render: renderConfig, lorretta: lorrettaConfig } = useReelConfig();
  const [queueing, setQueueing] = useState(false);
  const [stale, setStale] = useState(false);
  const [sending, setSending] = useState(false);
  const [preferClean, setPreferClean] = useState(false);
  const [lastHandoff, setLastHandoff] = useState<LorrettaHandoffResult | null>(null);

  const draft = parseReelDraft(task.draft_payload);
  const render = renderMetadata(task.draft_payload);
  const handoff = lorrettaMetadata(task.draft_payload);
  const video = handoffVideo(render, preferClean);
  const unlocked = task.critic_passed && task.status !== "failed" && !dirty;
  const canSend = Boolean(video) && task.critic_passed && SENDABLE.has(task.status) && !dirty;
  const live = Boolean(lorrettaConfig?.make_configured);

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
      const { handoff: queued, created, refreshed, stale: isStale } = result.data;
      setTicket(queued);
      setStale(isStale);
      toast({
        kind: isStale ? "error" : "success",
        title: created
          ? `${queued.spec_code} queued for Q`
          : refreshed
            ? `${queued.spec_code} refreshed with the approved script and avatar`
            : `${queued.spec_code} already queued`,
        body: didCopy
          ? "Cursor Render Command copied. Paste it into Cursor to render with your HeyGen credits."
          : "Ticket ready. Tap Copy Render Command to copy the Cursor prompt.",
      });
    });
  }

  async function sendToLorretta() {
    const resend = live && handoff.status === "sent";
    if (resend && !window.confirm("This reel already went to Lorretta. Send it again (new Drive file and Trello card)?")) return;
    setSending(true);
    const result = await callStratt<LorrettaHandoffResult>("/api/stratt/lorretta-handoff", {
      task_id: task.id,
      prefer_clean_video: preferClean,
      ...(resend ? { resend: true } : {}),
    });
    setSending(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Lorretta handoff failed"), body: result.message });
      return;
    }
    const sent = result.data;
    setLastHandoff(sent);
    const cut = sent.packet.captioned_only ? "Captioned" : "Clean";
    toast(
      sent.mode === "dry_run"
        ? {
            kind: "info",
            title: "Lorretta handoff recorded (dry run)",
            body: `${cut} MP4 packet previewed below. Set MAKE_LORRETTA_WEBHOOK_URL to send it to Make.com.`,
          }
        : {
            kind: "success",
            title: "Sent to Lorretta",
            body: sent.awaiting_links
              ? `${cut} MP4 accepted by Make.com. Drive and Trello links attach when the upload finishes.`
              : `${cut} MP4 archived in Google Drive with a Trello card.`,
          },
    );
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
  const linkButton = `${button} border border-line text-ink-dim hover:text-ink`;
  const cutButton = (active: boolean) =>
    `flex min-h-11 flex-1 items-center justify-center rounded px-3 text-xs font-medium transition disabled:opacity-40 md:min-h-8 ${
      active ? "bg-signal-emerald text-obsidian" : "text-ink-dim hover:text-ink"
    }`;
  const sendLabel = sending
    ? "Sending to Lorretta..."
    : !live
      ? "Send to Lorretta (Dry Run)"
      : handoff.status === "sent"
        ? "Resend to Lorretta"
        : "Send to Lorretta (Drive + Trello)";

  return (
    <section className="space-y-3 rounded-lg border p-3" style={{ borderColor: `${STOOPS_GOLD}55`, backgroundColor: `${STOOPS_GOLD}0d` }}>
      <div className="flex flex-wrap items-center gap-2">
        <Clapperboard className="h-4 w-4" style={{ color: STOOPS_GOLD }} />
        <span className="text-sm font-medium text-ink">Bearded Agent HeyGen Reel</span>
        <Badge color={STOOPS_GOLD}>{format.label}</Badge>
        <Badge color="#8b98b0">{draft.target_duration_seconds}s</Badge>
        <Badge color="#8b98b0">9:16 1080p</Badge>
      </div>

      {video && (
        <div className="space-y-3 rounded-md border p-3" style={{ borderColor: `${EMERALD}66`, backgroundColor: `${EMERALD}12` }}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge color={EMERALD} solid>
              <Video className="h-3 w-3" /> Video Ready
            </Badge>
            <Badge color={render.captionedVideoUrl ? EMERALD : "#8b98b0"}>
              {render.captionedVideoUrl ? "Burned-in captions" : "No captioned cut"}
            </Badge>
            {render.videoId && <span className="font-mono text-[10px] text-ink-faint">{render.videoId}</span>}
            {render.specCode && <span className="font-mono text-[10px] text-ink-faint">{render.specCode}</span>}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {render.captionedVideoUrl && (
              <a
                href={render.captionedVideoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`${button} border border-signal-emerald/50 text-signal-emerald hover:bg-signal-emerald/10`}
              >
                <ExternalLink className="h-3.5 w-3.5" /> Captioned MP4 (Ready to Post)
              </a>
            )}
            {render.videoUrl && (
              <a href={render.videoUrl} target="_blank" rel="noopener noreferrer" download className={linkButton}>
                <Download className="h-3.5 w-3.5" /> Clean MP4
              </a>
            )}
            {render.subtitleUrl && (
              <a href={render.subtitleUrl} target="_blank" rel="noopener noreferrer" download className={linkButton}>
                <FileText className="h-3.5 w-3.5" /> Subtitles (.srt)
              </a>
            )}
            {!render.captionedVideoUrl && !render.videoUrl && render.shareUrl && (
              <a href={render.shareUrl} target="_blank" rel="noopener noreferrer" className={linkButton}>
                <ExternalLink className="h-3.5 w-3.5" /> Watch video
              </a>
            )}
          </div>

          <div className="space-y-2 border-t border-signal-emerald/20 pt-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-ink">
              <Send className="h-3.5 w-3.5 text-signal-emerald" />
              Lorretta handoff
              <span className="font-normal text-ink-faint">Make.com → Google Drive + Trello</span>
              <Badge color={live ? EMERALD : STOOPS_GOLD}>{lorrettaConfig ? (live ? "make.com live" : "dry run mode") : "checking"}</Badge>
            </div>

            {handoff.status === "sent" && (
              <div className="flex flex-wrap items-center gap-2">
                <Badge color={EMERALD} solid>
                  <CheckCircle2 className="h-3 w-3" /> Sent to Lorretta
                </Badge>
                <span className="text-[11px] text-ink-faint">
                  {formatWhen(handoff.sentAt)}
                  {handoff.cut ? ` · ${handoff.cut} cut` : ""}
                </span>
              </div>
            )}
            {handoff.status === "dry_run" && (
              <p className="text-[11px] text-ink-dim">
                Dry run recorded {formatWhen(handoff.handoffAt)}
                {handoff.cut ? ` (${handoff.cut} cut)` : ""}. Nothing left STRATT.
              </p>
            )}
            {handoff.status === "sending" && <p className="text-[11px] text-ink-dim">Sending to Make.com since {formatWhen(handoff.handoffAt)}...</p>}
            {handoff.status === "failed" && (
              <p className="flex items-start gap-1.5 text-[11px] text-signal-crimson">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                The last handoff failed {formatWhen(handoff.handoffAt)}. Retry, or check the Make.com scenario history.
              </p>
            )}

            {(handoff.google_drive_video_url || handoff.google_drive_folder_url || handoff.trello_card_url) && (
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {handoff.google_drive_video_url && (
                  <a href={handoff.google_drive_video_url} target="_blank" rel="noopener noreferrer" className={linkButton}>
                    <FolderOpen className="h-3.5 w-3.5" /> Google Drive Master
                  </a>
                )}
                {!handoff.google_drive_video_url && handoff.google_drive_folder_url && (
                  <a href={handoff.google_drive_folder_url} target="_blank" rel="noopener noreferrer" className={linkButton}>
                    <FolderOpen className="h-3.5 w-3.5" /> Google Drive Folder
                  </a>
                )}
                {handoff.trello_card_url && (
                  <a href={handoff.trello_card_url} target="_blank" rel="noopener noreferrer" className={linkButton}>
                    <SquareKanban className="h-3.5 w-3.5" /> Trello Card
                  </a>
                )}
              </div>
            )}
            {handoff.status === "sent" && !handoff.google_drive_video_url && !handoff.trello_card_url && (
              <p className="text-[11px] text-ink-faint">Make.com accepted the reel; Drive and Trello links appear here when its callback lands.</p>
            )}

            <div className="flex rounded-md border border-line p-0.5" role="group" aria-label="Video cut to send">
              <button
                type="button"
                disabled={!render.captionedVideoUrl}
                onClick={() => setPreferClean(false)}
                className={cutButton(video.cut === "captioned")}
              >
                Captioned MP4
              </button>
              <button
                type="button"
                disabled={!render.videoUrl}
                onClick={() => setPreferClean(true)}
                className={cutButton(video.cut === "clean")}
              >
                Clean MP4
              </button>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <button
                type="button"
                disabled={!canSend || sending}
                title={canSend ? undefined : "The QC Critic must pass (and edits must be saved) before the reel goes to Lorretta."}
                onClick={sendToLorretta}
                className={`${button} bg-signal-emerald text-obsidian hover:bg-signal-emerald/90`}
              >
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                {sendLabel}
              </button>
              <button
                type="button"
                onClick={() =>
                  copy(
                    buildSocialPacket(draft, render, preferClean),
                    "Lorretta handoff copied",
                    `${video.cut === "captioned" ? "Captioned" : "Clean"} video link + caption + hashtags.`,
                  )
                }
                className={`${button} border border-signal-emerald/50 text-signal-emerald hover:bg-signal-emerald/10`}
              >
                <ClipboardCopy className="h-3.5 w-3.5" /> Copy Lorretta Handoff (Video + Caption)
              </button>
            </div>

            {lastHandoff && (
              <details className="rounded-md border border-line bg-obsidian/40 p-2 text-[11px] text-ink-dim">
                <summary className="cursor-pointer select-none text-ink">
                  {lastHandoff.mode === "dry_run" ? "Dry-run packet for Make.com" : "Packet sent to Make.com"} ({lastHandoff.packet.filename_slug})
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px]">
                  {JSON.stringify(lastHandoff.packet, null, 2)}
                </pre>
                <button
                  type="button"
                  onClick={() => copy(JSON.stringify(lastHandoff.packet, null, 2), "Make.com packet copied")}
                  className="mt-2 flex min-h-11 items-center gap-1.5 text-[11px] text-ink-dim hover:text-ink md:min-h-0"
                >
                  <ClipboardCopy className="h-3 w-3" /> Copy packet JSON
                </button>
              </details>
            )}
          </div>
        </div>
      )}

      {!unlocked ? (
        <p className="flex items-start gap-2 text-[11px] text-ink-dim">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" />
          {dirty
            ? "Save your edits so the Critic can re-check them before copying, rendering, or sending."
            : "The Studio packet, HeyGen render, and Lorretta handoff unlock once the Stoops Insurance QC Critic passes this reel."}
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
                onClick={() => copy(buildStudioPacket(draft, renderConfig), "HeyGen Studio packet copied", "Script, framing, and cutaways.")}
                className={`${button} text-obsidian hover:opacity-90`}
                style={{ backgroundColor: STOOPS_GOLD }}
              >
                <ClipboardCopy className="h-3.5 w-3.5" /> Copy HeyGen Studio Packet
              </button>
              <button
                type="button"
                onClick={() =>
                  copy(
                    buildSocialPacket(draft, render, preferClean),
                    "Lorretta social packet copied",
                    video ? "Includes the rendered video link." : "Video link fills in after the render.",
                  )
                }
                className={linkButton}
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
              {renderConfig.look.name} · {renderConfig.voice.name} voice · {renderConfig.engine_label}
              {renderConfig.fallback_engine ? ` (one ${ENGINE_LABELS[renderConfig.fallback_engine]} retry)` : ""} ·{" "}
              {HEYGEN_RENDER_DEFAULTS.aspect_ratio}{" "}
              {HEYGEN_RENDER_DEFAULTS.dimensions} · burned-in captions + .srt. Queuing is free; credits are spent only when you
              run the command in Cursor.
            </p>
            {renderConfig.overrides.length > 0 && (
              <p className="text-[10px] text-ink-faint">Env override: {renderConfig.overrides.join(", ")}</p>
            )}
            {renderConfig.errors.length > 0 && (
              <p className="flex items-start gap-1.5 text-[11px] text-signal-crimson">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {renderConfig.errors.join("; ")}. Fix the env value before queuing.
              </p>
            )}
            {ticket && (
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-sm font-semibold text-signal-cyan">{ticket.spec_code}</code>
                <Badge color={HANDOFF_COLORS[ticket.status]}>{humanize(ticket.status)}</Badge>
              </div>
            )}
            {stale && (
              <p className="flex items-start gap-1.5 text-[11px] text-signal-gold">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                This ticket already left the queue with an earlier script or avatar config. Review it in the Q Relay drawer before
                rendering again.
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
