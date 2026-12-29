import { z } from "zod";

export const DOC_SYNC_TRIGGERS = ["daily_cron", "post_call", "manual_ui", "voice_call"] as const;
export type DocSyncTrigger = (typeof DOC_SYNC_TRIGGERS)[number];

export const DOC_SYNC_STATUSES = ["sent", "dry_run", "skipped_unchanged", "failed"] as const;
export type DocSyncStatus = (typeof DOC_SYNC_STATUSES)[number];

export const docSyncRequestSchema = z.object({
  force: z.boolean().optional(),
  dry_run: z.boolean().optional(),
  trigger_source: z.enum(["manual_ui", "voice_call"]).optional(),
});
export type DocSyncRequest = z.input<typeof docSyncRequestSchema>;

/** Only https links on docs.google.com are stored or shown. */
export function googleDocLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname === "docs.google.com" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

export type DocSyncCounts = Record<string, number | Record<string, number>>;

export type DocSyncResult = {
  sync_id: string;
  status: DocSyncStatus;
  skipped: boolean;
  reason: "unchanged" | "requested" | "webhook_not_configured" | null;
  trigger_source: DocSyncTrigger;
  content_hash: string;
  generated_at: string;
  summary_counts: DocSyncCounts;
  doc_url: string | null;
  /** Returned for dry runs and live sends so the UI can preview exactly what Make.com receives. */
  sync_entry_text: string | null;
  /** Make.com answered with a doc_url that was not an https docs.google.com link. */
  ignored_doc_url: boolean;
};

export type DocSyncLogEntry = {
  id: string;
  trigger_source: DocSyncTrigger;
  status: DocSyncStatus;
  created_at: string;
  error_message: string | null;
};

export type DocSyncState = {
  make_configured: boolean;
  webhook_host: string | null;
  webhook_invalid: boolean;
  secret_configured: boolean;
  doc_url: string | null;
  last_sent_at: string | null;
  last: DocSyncLogEntry | null;
};
