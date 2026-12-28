import { httpsOrNull } from "./reel";

/**
 * Option A outbound handoff: STRATT HQ -> Make.com -> Google Drive (master MP4) + Trello (Lorretta's posting card).
 * These draft_payload keys are reel metadata (public.reel_metadata_keys(), migration 011): validated by the air-gap
 * trigger and written without resetting the Critic verdict.
 */
export const LORRETTA_STATUSES = ["dry_run", "sending", "sent", "failed"] as const;
export type LorrettaStatus = (typeof LORRETTA_STATUSES)[number];
export type VideoCut = "captioned" | "clean";

export type LorrettaPacket = {
  packet_version: 1;
  task_id: string;
  brand: "Stoops Insurance";
  title: string;
  filename_slug: string;
  series_format: string;
  target_duration_seconds: number;
  video_url_to_archive: string;
  /** true when video_url_to_archive is the burned-in subtitles cut. */
  captioned_only: boolean;
  captioned_video_url: string | null;
  clean_video_url: string | null;
  subtitle_url: string | null;
  /** HeyGen file links are signed; Make.com must download before this time. */
  video_url_expires_at: string | null;
  on_screen_caption_hook: string;
  lorretta_social_caption: string;
  spoken_script: string;
  dispatched_at: string;
};

export type LorrettaLinks = {
  google_drive_video_url: string | null;
  google_drive_folder_url: string | null;
  trello_card_url: string | null;
};

export type LorrettaHandoffResult = {
  mode: "dry_run" | "sent";
  /** Why a dry run happened. */
  reason: "requested" | "webhook_not_configured" | null;
  packet: LorrettaPacket;
  links: LorrettaLinks;
  /** Make.com accepted the packet but returned no links yet (async /api/webhooks/lorretta-ack will add them). */
  awaiting_links: boolean;
  ignored_links: string[];
  task_status: string;
};

export type LorrettaConfig = {
  make_configured: boolean;
  /** Host only (e.g. hook.us1.make.com); the webhook URL itself is never returned. */
  webhook_host: string | null;
  webhook_invalid: boolean;
  secret_configured: boolean;
};

const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);
const TRELLO_HOSTS = new Set(["trello.com"]);

function hostedLink(value: unknown, hosts: Set<string>) {
  const url = httpsOrNull(value);
  if (!url) return null;
  try {
    return hosts.has(new URL(url).hostname) ? url : null;
  } catch {
    return null;
  }
}

export const driveLink = (value: unknown) => hostedLink(value, DRIVE_HOSTS);
export const trelloLink = (value: unknown) => hostedLink(value, TRELLO_HOSTS);

export type LorrettaMetadata = LorrettaLinks & {
  status: LorrettaStatus | null;
  handoffAt: string | null;
  sentAt: string | null;
  cut: VideoCut | null;
};

export function lorrettaMetadata(payload: unknown): LorrettaMetadata {
  const record = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
  const str = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
  const status = str(record.lorretta_handoff_status);
  const cut = str(record.lorretta_video_cut);
  return {
    status: (LORRETTA_STATUSES as readonly string[]).includes(status ?? "") ? (status as LorrettaStatus) : null,
    handoffAt: str(record.lorretta_handoff_at),
    sentAt: str(record.lorretta_sent_at),
    cut: cut === "captioned" || cut === "clean" ? cut : null,
    google_drive_video_url: driveLink(record.google_drive_video_url),
    google_drive_folder_url: driveLink(record.google_drive_folder_url),
    trello_card_url: trelloLink(record.trello_card_url),
  };
}
