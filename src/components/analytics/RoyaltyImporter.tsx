"use client";

import { useRef, useState, type DragEvent } from "react";
import { FileSpreadsheet, FlaskConical, Loader2, Upload } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { buildSampleExport, parseKdpReport, type ImportRow } from "@/lib/analytics/kdpImport";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const CHUNK = 500;

type Outcome = { file: string; parsed: number; inserted: number; duplicates: number; skipped: number; sheets: string[]; warnings: string[] };

/** Drag-and-drop KDP report import: parsed in the browser, upserted on row_hash so re-imports never double count. */
export function RoyaltyImporter() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [month, setMonth] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function upsert(rows: ImportRow[]) {
    let inserted = 0;
    for (let start = 0; start < rows.length; start += CHUNK) {
      const { data, error } = await getSupabaseBrowserClient()
        .from("kdp_royalty_entries")
        .upsert(rows.slice(start, start + CHUNK), { onConflict: "row_hash", ignoreDuplicates: true })
        .select("id");
      if (error) throw new Error(error.message);
      inserted += data?.length ?? 0;
    }
    return inserted;
  }

  async function importData(data: ArrayBuffer, fileName: string) {
    setBusy(true);
    try {
      const parsed = await parseKdpReport(data, fileName, month || null);
      const inserted = parsed.rows.length ? await upsert(parsed.rows) : 0;
      const result = {
        file: fileName,
        parsed: parsed.rows.length,
        inserted,
        duplicates: parsed.rows.length - inserted,
        skipped: parsed.skipped,
        sheets: parsed.sheets,
        warnings: parsed.warnings,
      };
      setOutcome(result);
      toast({
        kind: parsed.rows.length ? "success" : "error",
        title: parsed.rows.length ? `${inserted} new royalty line${inserted === 1 ? "" : "s"} imported` : "Nothing to import",
        body: parsed.rows.length ? `${result.duplicates} already on file (deduplicated)` : parsed.warnings[0],
      });
    } catch (err) {
      toast({ kind: "error", title: "KDP import failed", body: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function importFiles(files: File[]) {
    for (const file of files) {
      if (!/\.(csv|xlsx|xls)$/i.test(file.name)) {
        toast({ kind: "error", title: "Unsupported file", body: `${file.name}: drop a KDP .csv or .xlsx report.` });
        continue;
      }
      await importData(await file.arrayBuffer(), file.name);
    }
  }

  async function loadSample() {
    const sample = await buildSampleExport();
    await importData(sample.data, sample.fileName);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    importFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={`rounded-lg border border-dashed p-3 transition ${dragging ? "border-signal-cyan bg-signal-cyan/5" : "border-line bg-obsidian/40"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <FileSpreadsheet className="h-4 w-4 text-signal-emerald" />
        <span className="text-xs font-medium text-ink">KDP royalty importer</span>
        <span className="text-[10px] text-ink-faint">.csv / .xlsx · parsed on this device</span>
      </div>
      <p className="mt-1 text-[11px] text-ink-dim">
        Drop the KDP Prior Month Royalties or Orders export. Title, ASIN, Marketplace, Format, Net Units / Paid Units, KENP,
        Currency, and Royalty are normalized; identical lines are skipped on re-import.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="flex min-h-11 items-center gap-1.5 rounded-md bg-signal-emerald px-3 text-xs font-semibold text-obsidian transition hover:bg-signal-emerald/90 disabled:opacity-40 md:min-h-0 md:py-1.5"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          Import report
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={loadSample}
          className="flex min-h-11 items-center gap-1.5 rounded-md border border-line px-3 text-xs text-ink-dim transition hover:text-ink disabled:opacity-40 md:min-h-0 md:py-1.5"
        >
          <FlaskConical className="h-3.5 w-3.5" />
          Load Sample KDP Export
        </button>
        <label className="flex items-center gap-1.5 text-[10px] text-ink-faint">
          Month if missing
          <input
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className="rounded-md border border-line bg-obsidian px-2 py-1.5 text-base text-ink md:py-1 md:text-xs"
          />
        </label>
        <input
          ref={input}
          type="file"
          multiple
          accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(event) => {
            importFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </div>
      {outcome && (
        <p className="mt-2 font-mono text-[10px] text-ink-dim">
          {outcome.file}: {outcome.parsed} lines from {outcome.sheets.join(", ") || "no sheets"} · <span className="text-signal-emerald">{outcome.inserted} new</span> ·{" "}
          {outcome.duplicates} duplicate · {outcome.skipped} skipped
          {outcome.warnings.length > 0 && <span className="text-signal-gold"> · {outcome.warnings.join(" ")}</span>}
        </p>
      )}
    </div>
  );
}
