"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCheck,
  ChevronDown,
  ImagePlus,
  Loader2,
  Plus,
  Sparkles,
  Square,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { formatUsd } from "@/lib/format";
import { coverAssetPath, plateAssetPath } from "@/lib/kdp/storage";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { humanize } from "@/lib/workspaces";
import { ACCEPTED_ART, removeArt, uploadArt, useSignedThumbs } from "./assets";
import { ContactSheet } from "./ContactSheet";
import { NewProjectForm } from "./NewProjectForm";
import { PlateLightbox } from "./PlateLightbox";
import { PrintPanel } from "./PrintPanel";
import { ProjectSettings } from "./ProjectSettings";
import { UploadPacket } from "./UploadPacket";
import {
  PROJECT_STATUS_COLORS,
  readiness,
  sheetItems,
  type KdpPlate,
  type SheetTarget,
} from "./model";

const BATCH_SIZE = 4;
const BILLING_CODES = new Set(["image_billing_required", "gemini_billing_required"]);

type Job = { target: SheetTarget; note?: string };
type Queue = { total: number; done: number; current: SheetTarget | null; spent: number };

const targetLabel = (target: SheetTarget) => (target === "cover" ? "cover" : `plate ${target}`);

/** Files named "cover*" go to the cover, names with a number go to that plate, the rest fill empty slots in order. */
function assignFiles(files: File[], plates: KdpPlate[]) {
  const used = new Set<SheetTarget>();
  const numbers = new Set(plates.map((plate) => plate.plate_number));
  const assigned: { file: File; target: SheetTarget }[] = [];
  const leftover: File[] = [];
  for (const file of files) {
    const name = file.name.replace(/\.[a-z0-9]+$/i, "");
    const number = Number(/(\d{1,3})(?!.*\d)/.exec(name)?.[1]);
    const target: SheetTarget | null = /cover/i.test(name) ? "cover" : numbers.has(number) ? number : null;
    if (target !== null && !used.has(target)) {
      used.add(target);
      assigned.push({ file, target });
    } else leftover.push(file);
  }
  const open = [...plates]
    .sort((a, b) => a.plate_number - b.plate_number)
    .filter((plate) => !used.has(plate.plate_number) && (!plate.storage_path || plate.status === "rejected"));
  const skipped: File[] = [];
  for (const file of leftover) {
    const slot = open.shift();
    if (slot) assigned.push({ file, target: slot.plate_number });
    else skipped.push(file);
  }
  return { assigned, skipped };
}

export function KdpStudioView() {
  const toast = useToast();
  const router = useRouter();
  const params = useSearchParams();
  const { rows: projects, loading, error, patchLocal: patchProject } = useRealtimeTable("kdp_book_projects", { orderBy: "updated_at" });
  const { rows: allPlates, patchLocal: patchPlate } = useRealtimeTable("kdp_book_plates", { orderBy: "plate_number", ascending: true });

  const requested = params.get("project");
  const project = projects.find((row) => row.id === requested) ?? projects[0] ?? null;
  const plates = useMemo(
    () => allPlates.filter((plate) => plate.project_id === project?.id).sort((a, b) => a.plate_number - b.plate_number),
    [allPlates, project?.id],
  );

  const [showNew, setShowNew] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [billingBlocked, setBillingBlocked] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<number | null>(null);
  const stopRequested = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const items = useMemo(() => (project ? sheetItems(project, plates) : []), [project, plates]);
  const thumbs = useSignedThumbs(items.map((item) => item.path).filter((path): path is string => Boolean(path)));
  const ready = project ? readiness(project, plates) : null;
  const busyTarget = queue?.current ?? null;

  const selectProject = useCallback((id: string) => router.replace(`/kdp?project=${id}`, { scroll: false }), [router]);

  // Keep the project status in step with Gate 1: print_ready once the cover and every plate slot are approved.
  const projectId = project?.id;
  const projectStatus = project?.status;
  const printReady = ready?.printReady ?? false;
  useEffect(() => {
    if (!projectId || !projectStatus) return;
    const next =
      printReady && (projectStatus === "artwork_review" || projectStatus === "draft")
        ? "print_ready"
        : !printReady && projectStatus === "print_ready"
          ? "artwork_review"
          : null;
    if (!next) return;
    getSupabaseBrowserClient()
      .from("kdp_book_projects")
      .update({ status: next })
      .eq("id", projectId)
      .then(({ error: updateError }) => {
        if (!updateError) patchProject(projectId, { status: next });
      });
  }, [projectId, projectStatus, printReady, patchProject]);

  async function runJobs(jobs: Job[]) {
    if (!project || !jobs.length || queue) return;
    stopRequested.current = false;
    let done = 0;
    let spent = 0;
    for (const job of jobs) {
      if (stopRequested.current) break;
      setQueue({ total: jobs.length, done, current: job.target, spent });
      const result = await callStratt<{ estimated_cost_usd: number }>("/api/stratt/kdp-image", {
        project_id: project.id,
        target: job.target,
        ...(job.note ? { note: job.note } : {}),
      });
      if (!result.ok) {
        if (BILLING_CODES.has(result.code)) setBillingBlocked(true);
        toast({
          kind: "error",
          title: strattErrorTitle(result.code, `Generating ${targetLabel(job.target)} failed`),
          body: result.message,
        });
        break;
      }
      done += 1;
      spent += result.data.estimated_cost_usd;
    }
    setQueue(null);
    if (done) {
      toast({
        kind: "success",
        title: `${done} image${done > 1 ? "s" : ""} ready for Gate 1`,
        body: `${formatUsd(spent)} estimated${stopRequested.current ? " · stopped early" : ""}`,
      });
    }
  }

  const nextJobs: Job[] = plates
    .filter((plate) => plate.status === "queued" || plate.status === "rejected")
    .slice(0, BATCH_SIZE)
    .map((plate) => ({ target: plate.plate_number, note: plate.status === "rejected" ? plate.revision_note ?? undefined : undefined }));

  async function decide(target: SheetTarget, status: "approved" | "rejected", note?: string) {
    if (!project) return;
    const supabase = getSupabaseBrowserClient();
    if (target === "cover") {
      const approved = status === "approved";
      const { error: updateError } = await supabase.from("kdp_book_projects").update({ cover_approved: approved }).eq("id", project.id);
      if (updateError) return toast({ kind: "error", title: "Cover update failed", body: updateError.message });
      patchProject(project.id, { cover_approved: approved });
      if (!approved && note) {
        toast({ kind: "info", title: "Cover sent back", body: "Regenerate it with your note from the zoom view." });
      }
      return;
    }
    const plate = plates.find((row) => row.plate_number === target);
    if (!plate) return;
    const patch = status === "rejected" ? { status, revision_note: note || plate.revision_note } : { status };
    const { error: updateError } = await supabase.from("kdp_book_plates").update(patch).eq("id", plate.id);
    if (updateError) return toast({ kind: "error", title: "Plate update failed", body: updateError.message });
    patchPlate(plate.id, patch);
  }

  async function approveAllAwaiting() {
    if (!project) return;
    const supabase = getSupabaseBrowserClient();
    const { data, error: updateError } = await supabase
      .from("kdp_book_plates")
      .update({ status: "approved" })
      .eq("project_id", project.id)
      .eq("status", "awaiting_layne")
      .not("storage_path", "is", null)
      .select("id");
    if (updateError) return toast({ kind: "error", title: "Bulk approval failed", body: updateError.message });
    for (const row of data ?? []) patchPlate(row.id, { status: "approved" });
    let coverApproved = false;
    if (project.cover_storage_path && !project.cover_approved) {
      const { error: coverError } = await supabase.from("kdp_book_projects").update({ cover_approved: true }).eq("id", project.id);
      if (!coverError) {
        patchProject(project.id, { cover_approved: true });
        coverApproved = true;
      }
    }
    toast({ kind: "success", title: "Gate 1 approvals saved", body: `${data?.length ?? 0} plates${coverApproved ? " + cover" : ""} approved` });
  }

  async function uploadToSlot(target: SheetTarget, file: File) {
    if (!project) return false;
    if (!ACCEPTED_ART.includes(file.type)) {
      toast({ kind: "error", title: "Unsupported file", body: `${file.name}: use PNG or JPG (the PDF compiler embeds only these).` });
      return false;
    }
    const supabase = getSupabaseBrowserClient();
    try {
      if (target === "cover") {
        const path = coverAssetPath(project.id, file.type, "upload");
        await uploadArt(file, path);
        const { error: updateError } = await supabase
          .from("kdp_book_projects")
          .update({ cover_storage_path: path, cover_approved: false })
          .eq("id", project.id);
        if (updateError) throw new Error(updateError.message);
        patchProject(project.id, { cover_storage_path: path, cover_approved: false });
        await removeArt(project.cover_storage_path);
      } else {
        const plate = plates.find((row) => row.plate_number === target);
        if (!plate) return false;
        const path = plateAssetPath(project.id, target, file.type, "upload");
        await uploadArt(file, path);
        const patch = { storage_path: path, status: "awaiting_layne" };
        const { error: updateError } = await supabase.from("kdp_book_plates").update(patch).eq("id", plate.id);
        if (updateError) throw new Error(updateError.message);
        patchPlate(plate.id, patch);
        await removeArt(plate.storage_path);
      }
      return true;
    } catch (err) {
      toast({ kind: "error", title: `Upload failed (${targetLabel(target)})`, body: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }

  async function uploadBatch(files: File[]) {
    if (!files.length) return;
    const { assigned, skipped } = assignFiles(files, plates);
    let ok = 0;
    for (const [index, { file, target }] of assigned.entries()) {
      setUploading(`Uploading ${index + 1}/${assigned.length} · ${targetLabel(target)}`);
      if (await uploadToSlot(target, file)) ok += 1;
    }
    setUploading(null);
    toast({
      kind: ok ? "success" : "error",
      title: `${ok} upload${ok === 1 ? "" : "s"} placed for Gate 1`,
      body: skipped.length ? `${skipped.length} file(s) skipped: no open slot left.` : "Approve them on the contact sheet.",
    });
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    uploadBatch(Array.from(event.dataTransfer.files));
  }

  return (
    <div className="mx-auto max-w-[1600px]">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <BookOpenCheck className="h-4 w-4 text-signal-indigo" />
        <h1 className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-ink">KDP Book Studio</h1>
        <span className="font-mono text-[10px] text-ink-faint">{loading ? "syncing" : "live"}</span>
        <p className="basis-full text-xs text-ink-dim sm:ml-auto sm:basis-auto">
          Gate 1: Layne approves the art · Gate 2: Layne uploads to KDP
        </p>
      </header>

      {error && (
        <p className="mb-4 rounded-md border border-signal-crimson/40 bg-signal-crimson/10 px-3 py-2 text-xs text-signal-crimson">{error}</p>
      )}

      <div className="no-scrollbar -mx-3 mb-3 flex gap-1 overflow-x-auto px-3 sm:mx-0 sm:px-0" role="tablist" aria-label="KDP projects">
        {projects.map((row) => {
          const selected = row.id === project?.id;
          return (
            <button
              key={row.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => selectProject(row.id)}
              className={`flex min-h-11 max-w-[16rem] shrink-0 items-center gap-2 rounded-lg border px-3 text-xs transition md:min-h-0 md:py-1.5 ${
                selected ? "border-line bg-panel-raised text-ink" : "border-transparent text-ink-dim hover:text-ink"
              }`}
              style={selected ? { boxShadow: "inset 0 -2px 0 #6366f1" } : undefined}
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: PROJECT_STATUS_COLORS[row.status] }} />
              <span className="truncate">{row.title}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setShowNew((value) => !value)}
          className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-dashed border-line px-3 text-xs text-ink-dim transition hover:text-ink md:min-h-0 md:py-1.5"
        >
          <Plus className="h-3.5 w-3.5" /> New book
        </button>
      </div>

      {(showNew || (!loading && !projects.length)) && (
        <section className="mb-4 rounded-lg border border-signal-indigo/40 bg-signal-indigo/5 p-3">
          <SectionLabel>New coloring book</SectionLabel>
          <p className="mb-2 text-[11px] text-ink-dim">
            Or promote an approved Little Blueberry <span className="font-mono">kdp_book_production_pack</span> mission from
            the Flight Deck with “Open in KDP Book Studio” to carry its keywords, description, and BISAC over.
          </p>
          <NewProjectForm
            onCreated={(id) => {
              setShowNew(false);
              selectProject(id);
            }}
          />
        </section>
      )}

      {project && ready && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0 space-y-3">
            <section className="rounded-lg border border-line bg-panel p-3">
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold text-ink">{project.title}</h2>
                  {project.subtitle && <p className="text-xs text-ink-dim">{project.subtitle}</p>}
                </div>
                <Badge color={PROJECT_STATUS_COLORS[project.status]}>{humanize(project.status)}</Badge>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-ink-dim">
                <span>
                  cover <span className={project.cover_approved ? "text-signal-emerald" : "text-signal-gold"}>{project.cover_approved ? "approved" : project.cover_storage_path ? "awaiting" : "missing"}</span>
                </span>
                <span>
                  plates <span className="text-ink">{Math.min(ready.approved, ready.slots)}</span>/{ready.slots} slots approved
                </span>
                <span>{ready.awaiting} awaiting Layne</span>
                <span>{plates.filter((plate) => plate.status === "queued").length} queued</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-obsidian">
                <div
                  className="h-full rounded-full bg-signal-emerald transition-all"
                  style={{ width: `${(Math.min(ready.approved, ready.slots) / Math.max(1, ready.slots)) * 100}%` }}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowSettings((value) => !value)}
                className="mt-2 flex min-h-11 items-center gap-1 text-[11px] text-ink-faint hover:text-ink md:min-h-0"
              >
                <ChevronDown className={`h-3.5 w-3.5 transition ${showSettings ? "rotate-180" : ""}`} /> Book settings
              </button>
              {showSettings && (
                <div className="mt-2">
                  <ProjectSettings key={`${project.id}:${project.updated_at}`} project={project} onPatched={(patch) => patchProject(project.id, patch)} />
                </div>
              )}
            </section>

            <section
              className={`rounded-lg border bg-panel p-3 transition ${dragging ? "border-signal-cyan bg-signal-cyan/5" : "border-line"}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(queue) || !nextJobs.length}
                  onClick={() => runJobs(nextJobs)}
                  className="flex min-h-11 items-center gap-1.5 rounded-md bg-signal-cyan px-3 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40 md:min-h-0 md:py-1.5"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Generate Next {Math.min(BATCH_SIZE, nextJobs.length) || BATCH_SIZE} Plates
                </button>
                <button
                  type="button"
                  disabled={Boolean(queue)}
                  onClick={() => runJobs([{ target: "cover" }])}
                  className="flex min-h-11 items-center gap-1.5 rounded-md border border-signal-indigo/60 px-3 text-xs font-medium text-signal-indigo transition hover:bg-signal-indigo/10 disabled:opacity-40 md:min-h-0 md:py-1.5"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  {project.cover_storage_path ? "Regenerate Cover" : "Generate Cover"}
                </button>
                <button
                  type="button"
                  disabled={Boolean(uploading)}
                  onClick={() => fileInput.current?.click()}
                  className="flex min-h-11 items-center gap-1.5 rounded-md border border-line px-3 text-xs text-ink-dim transition hover:text-ink disabled:opacity-40 md:min-h-0 md:py-1.5"
                >
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  Upload art
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept={ACCEPTED_ART.join(",")}
                  className="hidden"
                  onChange={(event) => {
                    uploadBatch(Array.from(event.target.files ?? []));
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  disabled={!ready.awaiting && !(project.cover_storage_path && !project.cover_approved)}
                  onClick={approveAllAwaiting}
                  className="flex min-h-11 items-center gap-1.5 rounded-md border border-signal-emerald/50 px-3 text-xs font-medium text-signal-emerald transition hover:bg-signal-emerald/10 disabled:opacity-40 md:ml-auto md:min-h-0 md:py-1.5"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Approve All Awaiting
                </button>
              </div>

              {queue && (
                <div className="mt-3 flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex justify-between font-mono text-[10px] text-ink-dim">
                      <span>
                        Generating {queue.current !== null ? targetLabel(queue.current) : ""} · {queue.done}/{queue.total}
                      </span>
                      <span>{formatUsd(queue.spent)}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-obsidian">
                      <div className="h-full rounded-full bg-signal-cyan transition-all" style={{ width: `${((queue.done + 0.5) / queue.total) * 100}%` }} />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      stopRequested.current = true;
                    }}
                    className="flex min-h-11 items-center gap-1 rounded-md border border-signal-crimson/50 px-3 text-xs text-signal-crimson transition hover:bg-signal-crimson/10 md:min-h-0 md:py-1.5"
                  >
                    <Square className="h-3 w-3" /> Stop
                  </button>
                </div>
              )}
              {uploading && <p className="mt-2 font-mono text-[10px] text-signal-cyan">{uploading}</p>}

              {billingBlocked && (
                <div className="mt-3 flex gap-2 rounded-md border border-signal-gold/50 bg-signal-gold/10 p-3 text-[11px] text-ink-dim">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-signal-gold" />
                  <p>
                    <span className="font-semibold text-signal-gold">Gemini image generation needs a paid tier on this key.</span> Enable
                    billing in Google AI Studio, or drop PNG/JPG art anywhere on this panel: files named <span className="font-mono">cover</span>{" "}
                    fill the cover, names with a number (<span className="font-mono">plate-07.png</span>) fill that plate, the rest fill the
                    next empty slots.
                  </p>
                </div>
              )}
              <p className="mt-2 text-[10px] text-ink-faint">
                Drag-and-drop PNG/JPG art here for any slot. Rejected plates regenerate with your tweak note in the next batch.
              </p>
            </section>

            <ContactSheet
              items={items}
              thumbs={thumbs}
              busy={busyTarget}
              onOpen={setZoom}
              onApprove={(target) => decide(target, "approved")}
              onReject={(index) => {
                setRejecting(index);
                setZoom(index);
              }}
            />
          </div>

          <aside className="space-y-3">
            <PrintPanel project={project} plates={plates} printReady={ready.printReady} />
            <UploadPacket project={project} printReady={ready.printReady} onPatched={(patch) => patchProject(project.id, patch)} />
          </aside>
        </div>
      )}

      {project && zoom !== null && items[zoom] && (
        <PlateLightbox
          key={rejecting ?? "zoom"}
          items={items}
          index={zoom}
          busy={busyTarget}
          generationLocked={Boolean(queue)}
          onIndex={setZoom}
          onClose={() => {
            setZoom(null);
            setRejecting(null);
          }}
          onApprove={(target) => decide(target, "approved")}
          onReject={(target, note) => decide(target, "rejected", note)}
          onRegenerate={(target, note) => runJobs([{ target, note: note || undefined }])}
          onUpload={(target, file) => {
            setUploading(`Uploading ${targetLabel(target)}`);
            uploadToSlot(target, file).finally(() => setUploading(null));
          }}
        />
      )}
    </div>
  );
}
