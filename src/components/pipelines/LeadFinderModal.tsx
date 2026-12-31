"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ExternalLink, KeyRound, Loader2, Search, Download } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { blockedRecipientDomain } from "@/lib/centravity/compliance";
import {
  DEFAULT_CARRIER_TARGET,
  EMAIL_SOURCES,
  LEAD_FINDER_SIZES,
  REJECTION_LABELS,
  manualLookupLinks,
  type EmailSource,
  type LeadCandidate,
  type LeadFinderConfig,
  type LeadFinderResult,
  type PipelineLeadsResult,
} from "@/lib/centravity/leads-shared";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { draftingSummary } from "./NewLeadModal";

type LeadFinderModalProps = {
  open: boolean;
  accent: string;
  onClose: () => void;
  onImported: (dealIds: string[]) => void;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const inputClass =
  "w-full rounded-md border border-line bg-obsidian px-3 py-2 text-base text-ink outline-none focus:border-signal-cyan/50 disabled:opacity-60 md:text-xs";
const cellInput =
  "w-full min-w-[9rem] rounded border border-transparent bg-transparent px-1.5 py-1 text-xs text-ink outline-none hover:border-line focus:border-signal-cyan/50 focus:bg-obsidian";

const SOURCE_LABELS: Record<EmailSource, string> = {
  maps: "Maps",
  website: "website",
  search: "Google search",
  apollo: "Apollo",
  hunter: "Hunter",
};

const carrierInbox = (candidate: LeadCandidate) => Boolean(candidate.email && blockedRecipientDomain(candidate.email));

const importable = (candidate: LeadCandidate) =>
  !candidate.already_in_pipeline &&
  Boolean(candidate.contact_name?.trim()) &&
  EMAIL_PATTERN.test(candidate.email?.trim() ?? "") &&
  !carrierInbox(candidate);

const lookupLink = "rounded border border-line px-1.5 py-0.5 text-[9px] font-semibold text-ink-dim transition hover:border-signal-cyan/50 hover:text-signal-cyan";

/** 1-click manual lookups for a lead no scraper could find a public email for. */
function LookupLinks({ candidate }: { candidate: LeadCandidate }) {
  const links = manualLookupLinks(candidate);
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-1 px-1.5">
      <span className="text-[9px] text-ink-faint">Find:</span>
      <a href={links.linkedin} target="_blank" rel="noreferrer noopener" title="LinkedIn people search" className={lookupLink}>
        LinkedIn
      </a>
      <a href={links.google} target="_blank" rel="noreferrer noopener" title="Google search for a public email" className={lookupLink}>
        Google
      </a>
      <a
        href={candidate.facebook_url ?? links.facebook}
        target="_blank"
        rel="noreferrer noopener"
        title={candidate.facebook_url ? "Agency Facebook page (check About for an email)" : "Facebook search"}
        className={lookupLink}
      >
        {candidate.facebook_url ? "FB page" : "Facebook"}
      </a>
    </span>
  );
}

/** Apify-backed agency search -> deduped preview -> import into the Centravity lead-ingest pipeline. */
export function LeadFinderModal({ open, accent, onClose, onImported }: LeadFinderModalProps) {
  const toast = useToast();
  const [config, setConfig] = useState<LeadFinderConfig | null>(null);
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [carrierTarget, setCarrierTarget] = useState(DEFAULT_CARRIER_TARGET);
  const [maxLeads, setMaxLeads] = useState<(typeof LEAD_FINDER_SIZES)[number]>(10);
  const [autoDraft, setAutoDraft] = useState(true);
  const [searching, setSearching] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<LeadFinderResult | null>(null);
  const [candidates, setCandidates] = useState<LeadCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void callStratt<LeadFinderConfig>("/api/centravity/lead-finder").then((response) => {
      if (!cancelled && response.ok) setConfig(response.data);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const visible = useMemo(
    () => (verifiedOnly ? candidates.filter((candidate) => candidate.email_source !== null) : candidates),
    [candidates, verifiedOnly],
  );
  const selectedLeads = candidates.filter((candidate) => selected.has(candidate.key) && importable(candidate));

  async function search(event: FormEvent) {
    event.preventDefault();
    setSearching(true);
    setResult(null);
    const response = await callStratt<LeadFinderResult>("/api/centravity/lead-finder", {
      city: city.trim(),
      state: state.trim().toUpperCase(),
      carrier_target: carrierTarget.trim() || DEFAULT_CARRIER_TARGET,
      max_leads: maxLeads,
    });
    setSearching(false);
    if (!response.ok) {
      if (response.code === "apify_not_configured") setConfig((current) => (current ? { ...current, configured: false } : current));
      toast({ kind: "error", title: strattErrorTitle(response.code, "Lead search failed"), body: response.message });
      return;
    }
    setResult(response.data);
    setCandidates(response.data.candidates);
    setSelected(new Set(response.data.candidates.filter(importable).map((candidate) => candidate.key)));
    const { stats } = response.data;
    const sources = EMAIL_SOURCES.filter((source) => stats.by_source[source])
      .map((source) => `${stats.by_source[source]} ${SOURCE_LABELS[source]}`)
      .join(", ");
    toast({
      kind: "success",
      title: `${stats.found} agencies found`,
      body: `${stats.with_email} with emails${sources ? ` (${sources})` : ""} · ${stats.already_in_pipeline} already in the pipeline${
        stats.carrier_inboxes_stripped ? ` · ${stats.carrier_inboxes_stripped} @statefarm.com inbox(es) discarded` : ""
      }.`,
    });
  }

  function edit(key: string, patch: Partial<Pick<LeadCandidate, "email" | "contact_name">>) {
    setCandidates((current) => current.map((candidate) => (candidate.key === key ? { ...candidate, ...patch } : candidate)));
  }

  function toggle(key: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function importSelected() {
    if (!result || !selectedLeads.length) return;
    setImporting(true);
    const response = await callStratt<PipelineLeadsResult>("/api/centravity/leads", {
      origin: "apify",
      leads: selectedLeads.map((candidate) => ({
        agency_name: candidate.agency_name.slice(0, 120),
        contact_name: candidate.contact_name!.trim(),
        contact_email: candidate.email!.trim(),
        city: candidate.city ?? undefined,
        state: candidate.state ?? undefined,
        website_url: candidate.website && /^https?:\/\//i.test(candidate.website) ? candidate.website.slice(0, 300) : undefined,
        source: "apify",
        carrier_focus: result.carrier_focus,
        auto_draft: autoDraft,
      })),
    });
    setImporting(false);
    if (!response.ok) {
      toast({ kind: "error", title: strattErrorTitle(response.code, "Import failed"), body: response.message });
      return;
    }
    const byEmail = new Map(response.data.results.flatMap((lead) => (lead.deal_id ? [[lead.email, lead.deal_id] as const] : [])));
    setCandidates((current) =>
      current.map((candidate) => {
        const dealId = candidate.email ? byEmail.get(candidate.email.trim().toLowerCase()) : undefined;
        return dealId ? { ...candidate, already_in_pipeline: true, existing_deal_id: dealId } : candidate;
      }),
    );
    setSelected(new Set());
    const created = response.data.results.filter((lead) => lead.deal_created);
    const rejected = response.data.results.filter((lead) => lead.drafting.startsWith("rejected:"));
    const matched = response.data.received - created.length - rejected.length;
    toast({
      kind: rejected.length && !created.length ? "error" : "success",
      title: `${created.length} lead(s) imported to Enriched`,
      body: [
        matched ? `${matched} matched existing cards.` : "",
        rejected.length ? `${rejected.length} rejected: ${REJECTION_LABELS[rejected[0].drafting] ?? rejected[0].drafting}.` : "",
        autoDraft ? draftingSummary(response.data.results) : "Auto-draft off.",
      ]
        .filter(Boolean)
        .join(" "),
    });
    onImported(created.flatMap((lead) => (lead.deal_id ? [lead.deal_id] : [])));
  }

  const footer = result ? (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-xs text-ink-dim">
        <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} className="accent-signal-cyan" />
        Only leads with verified emails
      </label>
      <label className="flex items-center gap-2 text-xs text-ink-dim">
        <input type="checkbox" checked={autoDraft} onChange={(e) => setAutoDraft(e.target.checked)} className="accent-signal-cyan" />
        Auto-draft sequences
      </label>
      <button
        type="button"
        onClick={importSelected}
        disabled={importing || !selectedLeads.length}
        className="ml-auto flex items-center gap-1.5 rounded-md bg-signal-cyan px-3 py-2 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40"
      >
        {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
        Import Selected Leads ({selectedLeads.length})
      </button>
    </div>
  ) : undefined;

  return (
    <Modal
      open={open}
      onClose={onClose}
      accent={accent}
      size="xl"
      title={
        <span className="flex items-center gap-2">
          <Search className="h-4 w-4" style={{ color: accent }} /> Find Agency Leads
        </span>
      }
      subtitle={
        <>
          Email waterfall: Google Maps → agent&apos;s own website → Google search
          {config?.hunter ? " → Hunter" : ""}
          {config?.apollo ? " → Apollo" : ""}. Corporate @statefarm.com inboxes are discarded. The carrier target only shapes the search and the
          internal carrier_focus tag; it never reaches outbound copy.
        </>
      }
      footer={footer}
    >
      {config && !config.configured && (
        <div className="mb-4 flex gap-2 rounded-lg border border-signal-gold/40 bg-signal-gold/5 p-3 text-xs text-ink-dim">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-signal-gold" />
          <div>
            <p className="font-semibold text-signal-gold">Apify is not connected</p>
            <p className="mt-1">
              Add <code className="rounded bg-obsidian px-1 font-mono text-ink">APIFY_API_TOKEN</code> to <code className="font-mono">.env.local</code> and
              the Vercel project, then restart. Optional: <code className="font-mono">APIFY_ACTOR_ID</code> (Maps actor, default{" "}
              <code className="font-mono">compass/crawler-google-places</code>) and <code className="font-mono">APIFY_CONTACT_ACTOR_ID</code> (website emails,
              default <code className="font-mono">vdrmota/contact-info-scraper</code>, or <code className="font-mono">none</code>),{" "}
              <code className="font-mono">APIFY_SEARCH_ACTOR_ID</code> (default <code className="font-mono">apify/google-search-scraper</code>), and the
              paid fallbacks <code className="font-mono">HUNTER_API_KEY</code> / <code className="font-mono">APOLLO_API_KEY</code>.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={search} className="grid gap-3 sm:grid-cols-[1fr_6rem_1.4fr_6rem_auto] sm:items-end">
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-ink-faint">City</span>
          <input required maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} disabled={searching} placeholder="Spokane" className={inputClass} />
        </label>
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-ink-faint">State</span>
          <input required minLength={2} maxLength={40} value={state} onChange={(e) => setState(e.target.value)} disabled={searching} placeholder="WA" className={inputClass} />
        </label>
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-ink-faint">Carrier Target (search only)</span>
          <input maxLength={80} value={carrierTarget} onChange={(e) => setCarrierTarget(e.target.value)} disabled={searching} className={inputClass} />
        </label>
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-ink-faint">Max Leads</span>
          <select value={maxLeads} onChange={(e) => setMaxLeads(Number(e.target.value) as (typeof LEAD_FINDER_SIZES)[number])} disabled={searching} className={inputClass}>
            {LEAD_FINDER_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={searching || config?.configured === false}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-signal-cyan px-4 py-2 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40 md:min-h-0"
        >
          {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          Search
        </button>
      </form>

      {searching && (
        <p className="mt-4 flex items-center gap-2 text-xs text-ink-dim">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-signal-cyan" />
          Crawling Google Maps and agency websites on Apify. This usually takes 1-3 minutes.
        </p>
      )}

      {result?.warnings.map((warning) => (
        <p key={warning} className="mt-3 text-[11px] text-signal-gold">
          {warning}
        </p>
      ))}

      {result && (
        <div className="mt-4 overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-xs">
            <thead className="bg-panel-raised/60 font-mono text-[10px] uppercase tracking-wider text-ink-faint">
              <tr>
                <th className="w-8 px-2 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all importable leads"
                    checked={visible.some(importable) && visible.filter(importable).every((candidate) => selected.has(candidate.key))}
                    onChange={(e) => visible.filter(importable).forEach((candidate) => toggle(candidate.key, e.target.checked))}
                    className="accent-signal-cyan"
                  />
                </th>
                <th className="px-2 py-2">Agency</th>
                <th className="px-2 py-2">Owner / Agent</th>
                <th className="px-2 py-2">Email</th>
                <th className="px-2 py-2">City / State</th>
                <th className="px-2 py-2">Website</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-ink-faint">
                    {candidates.length ? "No leads with verified emails in this search." : "No agencies matched this search."}
                  </td>
                </tr>
              )}
              {visible.map((candidate) => {
                const canImport = importable(candidate);
                return (
                  <tr key={candidate.key} className={`border-t border-line ${candidate.already_in_pipeline ? "opacity-60" : ""}`}>
                    <td className="px-2 py-1.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${candidate.agency_name}`}
                        disabled={!canImport}
                        checked={canImport && selected.has(candidate.key)}
                        onChange={(e) => toggle(candidate.key, e.target.checked)}
                        className="accent-signal-cyan"
                      />
                    </td>
                    <td className="max-w-[16rem] px-2 py-1.5">
                      <p className="truncate text-ink" title={candidate.agency_name}>
                        {candidate.agency_name}
                      </p>
                      {candidate.already_in_pipeline && <Badge color="#f59e0b">Already in Pipeline</Badge>}
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        value={candidate.contact_name ?? ""}
                        onChange={(e) => edit(candidate.key, { contact_name: e.target.value })}
                        disabled={candidate.already_in_pipeline}
                        placeholder="Add owner name"
                        maxLength={120}
                        aria-label={`Owner name for ${candidate.agency_name}`}
                        className={cellInput}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="email"
                        value={candidate.email ?? ""}
                        onChange={(e) => edit(candidate.key, { email: e.target.value })}
                        disabled={candidate.already_in_pipeline}
                        placeholder="Add email"
                        maxLength={254}
                        aria-label={`Email for ${candidate.agency_name}`}
                        className={`${cellInput} ${
                          candidate.email && (!EMAIL_PATTERN.test(candidate.email.trim()) || carrierInbox(candidate)) ? "text-signal-crimson" : ""
                        }`}
                      />
                      {carrierInbox(candidate) ? (
                        <span className="px-1.5 font-mono text-[9px] uppercase text-signal-crimson">@statefarm.com inbox blocked</span>
                      ) : candidate.email_source && candidate.email ? (
                        <span className="px-1.5 font-mono text-[9px] uppercase text-signal-emerald">found · {SOURCE_LABELS[candidate.email_source]}</span>
                      ) : null}
                      {!candidate.email?.trim() && !candidate.already_in_pipeline && <LookupLinks candidate={candidate} />}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-ink-dim">{[candidate.city, candidate.state].filter(Boolean).join(", ") || "-"}</td>
                    <td className="max-w-[12rem] px-2 py-1.5">
                      {candidate.website ? (
                        <a
                          href={candidate.website}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="flex items-center gap-1 truncate text-signal-cyan hover:underline"
                        >
                          <span className="truncate">{candidate.website.replace(/^https?:\/\/(www\.)?/, "")}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-ink-faint">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
