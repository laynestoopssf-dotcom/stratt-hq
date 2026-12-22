"use client";

import { useState } from "react";
import { ClipboardList, ExternalLink, Loader2, Rocket } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { CopyButton } from "@/components/ui/CopyButton";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { PAPER_LABELS } from "@/lib/kdp/geometry";
import { KEYWORD_MAX_CHARS, KEYWORD_SLOTS, readMetadata } from "@/lib/kdp/metadata";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { specOf, type KdpProject } from "./model";

function Field({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-md border border-line bg-obsidian/60 p-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">{label}</p>
          {children ?? <p className="break-words text-xs text-ink">{value || <span className="text-ink-faint">(empty)</span>}</p>}
        </div>
        <CopyButton value={value} />
      </div>
    </div>
  );
}

/** Gate 2: everything Layne pastes into kdp.amazon.com, one copy button per field. */
export function UploadPacket({ project, printReady, onPatched }: { project: KdpProject; printReady: boolean; onPatched: (patch: Partial<KdpProject>) => void }) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const metadata = readMetadata(project.kdp_metadata);
  const spec = specOf(project);
  const keywords = Array.from({ length: KEYWORD_SLOTS }, (_, index) => metadata.keywords[index] ?? "");
  const imageModel = metadata.image_model ? `Google Gemini (${metadata.image_model})` : "Google Gemini";

  const settings = [
    `Ink and paper type: ${PAPER_LABELS[spec.paperType]}`,
    `Trim size: ${spec.trimWidthIn} x ${spec.trimHeightIn} in`,
    `Bleed settings: ${spec.includeBleed ? "Bleed (PDF only)" : "No bleed"}`,
    "Paperback cover finish: Matte",
    `Page count (from interior PDF): ${spec.pageCount}`,
  ].join("\n");

  const disclosure = [
    "Did you use AI tools in creating texts, images, and/or translations in your book? Yes",
    `Images: AI-generated - Entire work, ${metadata.ai_images ? "with minimal or no editing" : "with extensive editing"}. Tool: ${imageModel}`,
    `Texts: ${metadata.ai_text ? "AI-generated - Some sections, with extensive editing" : "None (interior text is the fixed title and bonus-page template)"}`,
    "Translations: None",
  ].join("\n");

  async function patch(update: Partial<KdpProject>, success: string) {
    setSaving(true);
    const { data, error } = await getSupabaseBrowserClient()
      .from("kdp_book_projects")
      .update(update)
      .eq("id", project.id)
      .select()
      .single();
    setSaving(false);
    if (error) {
      toast({ kind: "error", title: "Update failed", body: error.message });
      return;
    }
    onPatched(data);
    toast({ kind: "success", title: success });
  }

  return (
    <section className="rounded-lg border border-line bg-panel p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <ClipboardList className="h-4 w-4 text-signal-gold" />
        <SectionLabel>Gate 2 · KDP upload packet</SectionLabel>
        <a
          href="https://kdp.amazon.com/en_US/bookshelf"
          target="_blank"
          rel="noreferrer"
          className="ml-auto flex min-h-11 items-center gap-1 text-[11px] text-signal-cyan hover:underline md:min-h-0"
        >
          kdp.amazon.com <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <div className="space-y-2">
        <Field label="Book title" value={project.title} />
        <Field label="Subtitle" value={project.subtitle ?? ""} />
        <Field label="Author / imprint" value={project.author_imprint} />
        <Field label="Description (HTML)" value={metadata.description_html}>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-ink-dim">
            {metadata.description_html || "(dispatch the KDP production pack to draft this)"}
          </pre>
        </Field>

        <div className="rounded-md border border-line bg-obsidian/60 p-2">
          <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-faint">7 backend keywords</p>
          <ol className="space-y-1.5">
            {keywords.map((keyword, index) => {
              const over = keyword.length > KEYWORD_MAX_CHARS;
              return (
                <li key={index} className="flex items-center gap-2">
                  <span className="w-4 font-mono text-[10px] text-ink-faint">{index + 1}</span>
                  <span className={`min-w-0 flex-1 truncate text-xs ${keyword ? "text-ink" : "text-ink-faint"}`}>{keyword || "(empty)"}</span>
                  <Badge color={!keyword ? "#56627a" : over ? "#ef4444" : "#10b981"}>
                    {keyword.length}/{KEYWORD_MAX_CHARS}
                  </Badge>
                  <CopyButton value={keyword} />
                </li>
              );
            })}
          </ol>
        </div>

        <Field label="BISAC categories" value={metadata.bisac.join("\n")}>
          <ul className="space-y-0.5 text-xs text-ink">
            {metadata.bisac.length ? metadata.bisac.map((code) => <li key={code}>{code}</li>) : <li className="text-ink-faint">(empty)</li>}
          </ul>
        </Field>
        <Field label="Print settings (KDP dropdowns)" value={settings}>
          <pre className="whitespace-pre-wrap font-mono text-[11px] text-ink-dim">{settings}</pre>
        </Field>
        <Field label="AI-generated content disclosure" value={disclosure}>
          <pre className="whitespace-pre-wrap font-mono text-[11px] text-ink-dim">{disclosure}</pre>
          <label className="mt-1.5 flex min-h-11 items-center gap-2 text-[11px] text-ink-dim md:min-h-0">
            <input
              type="checkbox"
              checked={metadata.ai_text}
              disabled={saving}
              onChange={(event) =>
                patch({ kdp_metadata: { ...metadata, ai_text: event.target.checked } }, "Disclosure updated")
              }
            />
            Book text was AI-generated
          </label>
        </Field>
        {metadata.ai_checklist.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-[11px] text-ink-dim">
            {metadata.ai_checklist.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
      </div>

      <button
        type="button"
        disabled={!printReady || saving || project.status === "uploaded_to_kdp"}
        title={printReady ? undefined : "Approve the cover and every plate slot first"}
        onClick={() => patch({ status: "uploaded_to_kdp" }, "Marked as uploaded to KDP")}
        className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md bg-signal-gold px-3 text-xs font-semibold text-obsidian transition hover:bg-signal-gold/90 disabled:opacity-40 md:min-h-0 md:py-2"
      >
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />}
        {project.status === "uploaded_to_kdp" ? "Uploaded to KDP" : "I uploaded this to KDP"}
      </button>
    </section>
  );
}
