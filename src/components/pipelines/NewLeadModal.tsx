"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, Loader2, UserPlus } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { CARRIER_FOCUS_OPTIONS, type DuplicateLeadInfo, type PipelineLeadsResult } from "@/lib/centravity/leads-shared";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { humanize } from "@/lib/workspaces";

type NewLeadModalProps = {
  open: boolean;
  accent: string;
  onClose: () => void;
  /** Closes the modal and opens the card's drawer: the new card, or the existing one from the duplicate callout. */
  onOpenDeal: (dealId: string) => void;
};

const EMPTY = {
  agency_name: "",
  contact_name: "",
  contact_email: "",
  contact_title: "",
  city: "",
  state: "",
  website_url: "",
  carrier_focus: "independent",
  pain_signal: "",
};

const inputClass =
  "w-full rounded-md border border-line bg-obsidian px-3 py-2 text-base text-ink outline-none focus:border-signal-cyan/50 disabled:opacity-60 md:text-xs";

/** "agency.com" -> "https://agency.com"; blank stays blank. */
export function normalizeWebsite(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export const draftingSummary = (results: PipelineLeadsResult["results"]) => {
  const queued = results.filter((result) => result.drafting === "queued").length;
  return queued ? `${queued} 3-step sequence(s) drafting in the background.` : "No drafts queued.";
};

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-ink-faint">
        {label}
        {required && <span className="text-signal-crimson"> *</span>}
      </span>
      {children}
    </label>
  );
}

/** Manual Centravity prospect entry: the lead-ingest pipeline behind the owner session. */
export function NewLeadModal({ open, accent, onClose, onOpenDeal }: NewLeadModalProps) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [autoDraft, setAutoDraft] = useState(true);
  const [saving, setSaving] = useState(false);

  const [duplicate, setDuplicate] = useState<{ email: string; existing: DuplicateLeadInfo } | null>(null);

  const set = (key: keyof typeof EMPTY) => (value: string) => {
    if (key === "contact_email") setDuplicate(null);
    setForm((current) => ({ ...current, [key]: value }));
  };

  function finish(dealId: string) {
    setForm(EMPTY);
    setAutoDraft(true);
    setDuplicate(null);
    onOpenDeal(dealId);
  }

  async function submit(event?: FormEvent, allowDuplicate = false) {
    event?.preventDefault();
    setSaving(true);
    const result = await callStratt<PipelineLeadsResult>("/api/centravity/leads", {
      origin: "manual_ui",
      allow_duplicate_email: allowDuplicate,
      leads: [
        {
          agency_name: form.agency_name.trim(),
          contact_name: form.contact_name.trim(),
          contact_email: form.contact_email.trim(),
          contact_title: form.contact_title.trim(),
          city: form.city.trim(),
          state: form.state.trim().toUpperCase(),
          website_url: normalizeWebsite(form.website_url),
          carrier_focus: form.carrier_focus,
          pain_signal: form.pain_signal.trim(),
          source: "manual",
          auto_draft: autoDraft,
        },
      ],
    });
    setSaving(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Lead not saved"), body: result.message });
      return;
    }
    const [lead] = result.data.results;
    if (lead.deduped && lead.existing) {
      setDuplicate({ email: lead.email, existing: lead.existing });
      return;
    }
    toast({
      kind: "success",
      title: `${form.agency_name.trim()} added to Enriched${allowDuplicate ? " (separate test card)" : ""}`,
      body: draftingSummary(result.data.results),
    });
    finish(lead.deal_id);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      accent={accent}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <UserPlus className="h-4 w-4" style={{ color: accent }} /> New Centravity Lead
        </span>
      }
      subtitle="Creates an Enriched prospect card. Carrier focus is an internal tag and is scrubbed from every outbound email."
    >
      <form id="new-lead-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Agency Name" required>
          <input required maxLength={120} value={form.agency_name} onChange={(e) => set("agency_name")(e.target.value)} disabled={saving} className={inputClass} />
        </Field>
        <Field label="Contact Name" required>
          <input required maxLength={120} value={form.contact_name} onChange={(e) => set("contact_name")(e.target.value)} disabled={saving} className={inputClass} />
        </Field>
        <Field label="Contact Email" required>
          <input required type="email" maxLength={254} value={form.contact_email} onChange={(e) => set("contact_email")(e.target.value)} disabled={saving} className={inputClass} />
        </Field>
        <Field label="Contact Title">
          <input maxLength={120} placeholder="Agency Owner" value={form.contact_title} onChange={(e) => set("contact_title")(e.target.value)} disabled={saving} className={inputClass} />
        </Field>
        <Field label="City">
          <input maxLength={80} value={form.city} onChange={(e) => set("city")(e.target.value)} disabled={saving} className={inputClass} />
        </Field>
        <Field label="State">
          <input maxLength={40} placeholder="WA" value={form.state} onChange={(e) => set("state")(e.target.value)} disabled={saving} className={inputClass} />
        </Field>
        <Field label="Website URL">
          <input maxLength={300} placeholder="agency.com" value={form.website_url} onChange={(e) => set("website_url")(e.target.value)} disabled={saving} className={inputClass} />
        </Field>
        <Field label="Carrier Focus (internal only)">
          <select value={form.carrier_focus} onChange={(e) => set("carrier_focus")(e.target.value)} disabled={saving} className={inputClass}>
            {CARRIER_FOCUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Pain Signal / Notes">
            <textarea
              rows={3}
              maxLength={500}
              placeholder="e.g. Hiring two producers; owner posts about tracking production in spreadsheets."
              value={form.pain_signal}
              onChange={(e) => set("pain_signal")(e.target.value)}
              disabled={saving}
              className={`${inputClass} resize-y`}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-xs text-ink-dim sm:col-span-2">
          <input type="checkbox" checked={autoDraft} onChange={(e) => setAutoDraft(e.target.checked)} disabled={saving} className="accent-signal-cyan" />
          Auto-draft 3-step sequence (Supervisor draft + QC Critic in the background)
        </label>
        {duplicate && (
          <div role="alert" className="rounded-md border border-signal-gold/40 bg-signal-gold/10 p-3 text-xs text-ink sm:col-span-2">
            <p className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal-gold" />
              <span>
                An existing card already uses <span className="font-mono">{duplicate.email}</span> ({duplicate.existing.title} ·{" "}
                {humanize(duplicate.existing.stage)}).
                {duplicate.existing.contact_name && <span className="block text-ink-dim">Contact on that card: {duplicate.existing.contact_name}</span>}
              </span>
            </p>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => finish(duplicate.existing.deal_id)}
                disabled={saving}
                className="rounded-md border border-signal-gold/40 px-3 py-1.5 font-semibold text-signal-gold transition hover:bg-signal-gold/10 disabled:opacity-40"
              >
                Open Existing Card
              </button>
              <button
                type="button"
                onClick={() => void submit(undefined, true)}
                disabled={saving}
                className="flex items-center gap-1.5 rounded-md bg-signal-gold px-3 py-1.5 font-semibold text-obsidian transition hover:bg-signal-gold/90 disabled:opacity-40"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Create Separate Test Card Anyway
              </button>
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-md border border-line px-3 py-2 text-xs text-ink-dim transition hover:text-ink">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-1.5 rounded-md bg-signal-cyan px-3 py-2 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
            Create Lead
          </button>
        </div>
      </form>
    </Modal>
  );
}
