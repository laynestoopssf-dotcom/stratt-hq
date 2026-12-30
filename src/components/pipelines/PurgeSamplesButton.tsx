"use client";

import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import type { PurgePreview, PurgeResult } from "@/lib/centravity/leads-shared";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";

/** Centravity header action: preview, confirm, then delete Sample: / simulator / @resend.dev cards. */
export function PurgeSamplesButton() {
  const toast = useToast();
  const [preview, setPreview] = useState<PurgePreview | null>(null);
  const [pending, setPending] = useState<"preview" | "purge" | null>(null);

  async function openPreview() {
    setPending("preview");
    const result = await callStratt<PurgePreview>("/api/centravity/purge-samples");
    setPending(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Could not scan for test cards"), body: result.message });
      return;
    }
    if (!result.data.deals.length) {
      toast({ kind: "info", title: "No sample or test cards", body: "Every Centravity card looks like a real lead." });
      return;
    }
    setPreview(result.data);
  }

  async function purge() {
    setPending("purge");
    const result = await callStratt<PurgeResult>("/api/centravity/purge-samples", {});
    setPending(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Purge failed"), body: result.message });
      return;
    }
    setPreview(null);
    toast({
      kind: "success",
      title: `Purged ${result.data.deleted_deals} test card(s)`,
      body: `${result.data.deleted_tasks} draft task(s) and ${result.data.deleted_outreach_rows} outreach row(s) removed. Real leads untouched.`,
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={openPreview}
        disabled={pending !== null}
        className="flex items-center gap-1.5 rounded-md border border-signal-crimson/40 px-2.5 py-1.5 text-[11px] text-signal-crimson transition hover:bg-signal-crimson/10 disabled:opacity-40"
      >
        {pending === "preview" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
        Purge Sample / Test Cards
      </button>
      <Modal
        open={preview !== null}
        onClose={() => pending === null && setPreview(null)}
        accent="#ef4444"
        title={`Delete ${preview?.deals.length ?? 0} sample / test card(s)?`}
        subtitle="Matches cards named Sample:, simulator leads, and @resend.dev inboxes. Linked draft tasks and outreach rows go too; the agent-run ledger is kept."
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPreview(null)}
              disabled={pending !== null}
              className="rounded-md border border-line px-3 py-2 text-xs text-ink-dim transition hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={purge}
              disabled={pending !== null}
              className="flex items-center gap-1.5 rounded-md bg-signal-crimson px-3 py-2 text-xs font-semibold text-white transition hover:bg-signal-crimson/90 disabled:opacity-40"
            >
              {pending === "purge" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              Delete {preview?.deals.length ?? 0} card(s) + {preview?.tasks ?? 0} task(s)
            </button>
          </div>
        }
      >
        <ul className="space-y-1 text-xs">
          {preview?.deals.map((deal) => (
            <li key={deal.id} className="flex items-center justify-between gap-3 rounded-md border border-line bg-obsidian/50 px-2.5 py-1.5">
              <span className="truncate text-ink">{deal.entity_name}</span>
              <span className="shrink-0 font-mono text-[10px] text-ink-faint">{deal.reason}</span>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
