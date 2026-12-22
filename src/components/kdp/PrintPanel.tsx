"use client";

import { useState } from "react";
import { BadgeCheck, FileDown, Loader2, Ruler } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import {
  PAPER_LABELS,
  choosePlates,
  coverLayoutIn,
  formatInches,
  interiorPageIn,
  plateSlots,
  toPt,
} from "@/lib/kdp/geometry";
import { readMetadata, stripHtml } from "@/lib/kdp/metadata";
import { downloadArt, saveBlob, slugify } from "./assets";
import { specOf, type KdpPlate, type KdpProject } from "./model";

const FETCH_CONCURRENCY = 6;

/** Both PDFs compile in the browser (pdf-lib + qrcode); art streams straight from the private bucket. */
export function PrintPanel({ project, plates, printReady }: { project: KdpProject; plates: KdpPlate[]; printReady: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<"interior" | "cover" | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  const spec = specOf(project);
  const page = interiorPageIn(spec);
  const cover = coverLayoutIn(spec);
  const slots = plateSlots(spec.pageCount);
  const spares = Math.max(0, plates.length - slots);
  const metadata = readMetadata(project.kdp_metadata);
  const fileBase = slugify(project.title);

  const compileProject = {
    title: project.title,
    subtitle: project.subtitle,
    authorImprint: project.author_imprint,
    qrBonusUrl: project.qr_bonus_url,
    qrBonusHeadline: project.qr_bonus_headline,
    blurb: stripHtml(metadata.description_html) || project.subtitle || "",
    spec,
  };

  async function downloadInterior() {
    setBusy("interior");
    try {
      const { compileInterior } = await import("@/lib/kdp/compile");
      const chosen = choosePlates(plates, slots, (plate) => Boolean(plate.storage_path));
      const withArt = chosen.filter((plate) => plate.storage_path);
      const bytes = new Map<string, Uint8Array | null>();
      let fetched = 0;
      setProgress(`Fetching art 0/${withArt.length}`);
      for (let start = 0; start < withArt.length; start += FETCH_CONCURRENCY) {
        await Promise.all(
          withArt.slice(start, start + FETCH_CONCURRENCY).map(async (plate) => {
            bytes.set(plate.id, await downloadArt(plate.storage_path!));
            fetched += 1;
            setProgress(`Fetching art ${fetched}/${withArt.length}`);
          }),
        );
      }
      setProgress("Compiling PDF");
      const { bytes: pdf, report } = await compileInterior(
        compileProject,
        chosen.map((plate) => ({
          plate_number: plate.plate_number,
          status: plate.status,
          caption: plate.caption,
          bytes: bytes.get(plate.id) ?? null,
        })),
      );
      saveBlob(pdf, `${fileBase}-interior-${report.pages}p${report.printReady ? "" : "-DRAFT"}.pdf`);
      toast({
        kind: report.printReady ? "success" : "info",
        title: report.printReady ? "Print-ready interior downloaded" : "Draft interior downloaded",
        body: `${report.pages} pages · ${report.approvedInSlots}/${report.slots} approved plates${
          report.placeholders ? ` · ${report.placeholders} draft placeholders` : ""
        }`,
      });
    } catch (err) {
      toast({ kind: "error", title: "Interior compile failed", body: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  async function downloadCover() {
    setBusy("cover");
    try {
      const { compileCover } = await import("@/lib/kdp/compile");
      setProgress("Fetching cover art");
      const art = project.cover_storage_path ? await downloadArt(project.cover_storage_path) : null;
      setProgress("Compiling PDF");
      const { bytes } = await compileCover(compileProject, { bytes: art, approved: project.cover_approved });
      saveBlob(bytes, `${fileBase}-cover-${cover.width.toFixed(3)}x${cover.height}in${project.cover_approved ? "" : "-DRAFT"}.pdf`);
      toast({ kind: "success", title: "Full wrap cover downloaded", body: `${cover.width.toFixed(3)}" x ${cover.height}" · spine ${formatInches(cover.spine, 4)}` });
    } catch (err) {
      toast({ kind: "error", title: "Cover compile failed", body: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  const rows: [string, string][] = [
    ["Trim", `${spec.trimWidthIn} x ${spec.trimHeightIn} in`],
    [
      "Interior page",
      `${page.width} x ${page.height} in (${toPt(page.width).toFixed(0)} x ${toPt(page.height).toFixed(0)} pt) · ${
        spec.includeBleed ? "bleed" : "no bleed"
      } · ${formatInches(0.375, 3)} safe margin`,
    ],
    ["Pages", `${spec.pageCount} = title + blank + ${slots} plates backed by blanks + QR bonus + blank`],
    ["Plate slots", `${slots} of ${plates.length} plates${spares ? ` (${spares} spare${spares > 1 ? "s" : ""})` : ""}`],
    ["Paper", PAPER_LABELS[spec.paperType]],
    ["Spine", `${spec.pageCount} x per-page = ${formatInches(cover.spine, 6)} · text ${cover.spineText ? "on" : "off (< 80 pages)"}`],
    ["Full wrap", `${formatInches(cover.width)} x ${formatInches(cover.height, 2)} (${toPt(cover.width).toFixed(2)} x ${toPt(cover.height).toFixed(0)} pt)`],
    ["Barcode box", `2.0 x 1.2 in white, lower-right of back cover, 0.25" from trim and spine`],
  ];

  return (
    <section className="rounded-lg border border-line bg-panel p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Ruler className="h-4 w-4 text-signal-cyan" />
        <SectionLabel>Print compiler</SectionLabel>
        <span className="ml-auto">
          {printReady ? (
            <Badge color="#10b981" solid>
              <BadgeCheck className="h-3 w-3" /> Print-ready
            </Badge>
          ) : (
            <Badge color="#f59e0b">draft preview</Badge>
          )}
        </span>
      </div>
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[11px]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-ink-faint">{label}</dt>
            <dd className="font-mono text-ink-dim">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={busy !== null}
          onClick={downloadInterior}
          className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md bg-signal-cyan px-3 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40 md:min-h-0 md:py-2"
        >
          {busy === "interior" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
          Download KDP Interior PDF ({spec.pageCount} Pages)
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={downloadCover}
          className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md border border-signal-indigo/60 px-3 text-xs font-semibold text-signal-indigo transition hover:bg-signal-indigo/10 disabled:opacity-40 md:min-h-0 md:py-2"
        >
          {busy === "cover" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
          Download KDP Full Wrap Cover PDF
        </button>
      </div>
      <p className="mt-2 font-mono text-[10px] text-ink-faint">
        {progress ?? (printReady ? "Cover + every plate slot approved." : "Unapproved slots compile as labelled DRAFT placeholders.")}
      </p>
    </section>
  );
}
