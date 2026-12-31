import type { Enums } from "@/types/database";

export type WorkspaceSlug = Enums<"workspace_slug">;

export type PipelineTrack = {
  key: string;
  label: string;
  stages: string[];
};

export type WorkspaceConfig = {
  slug: WorkspaceSlug;
  label: string;
  /** Compact pill label for phone lane switchers. */
  shortLabel: string;
  tagline: string;
  accent: string;
  airGapped: boolean;
  tracks: PipelineTrack[];
  quickSkills: { skill: string; label: string }[];
};

export const WORKSPACES: Record<WorkspaceSlug, WorkspaceConfig> = {
  centravity: {
    slug: "centravity",
    label: "Centravity",
    shortLabel: "Centravity",
    tagline: "B2B SaaS pipeline",
    accent: "#06b6d4",
    airGapped: false,
    tracks: [
      {
        key: "saas_pipeline",
        label: "SaaS Pipeline",
        stages: ["enriched", "sequence_active", "replied", "demo_booked", "demo_noshow", "beta_50", "full_mrr", "closed_lost"],
      },
    ],
    quickSkills: [
      { skill: "demo_noshow_followup", label: "Re-engage demo no-shows" },
      { skill: "lead_enrichment", label: "Enrich new leads" },
    ],
  },
  stoops_spokane: {
    slug: "stoops_spokane",
    label: "Stoops Insurance",
    shortLabel: "Stoops Ins.",
    tagline: "The Bearded Agent + partner intake",
    accent: "#f59e0b",
    airGapped: true,
    tracks: [
      {
        key: "partner_referral",
        label: "Partner Referral",
        stages: ["partner_intake", "partner_qualified", "referral_sent", "handoff_complete"],
      },
      {
        key: "community_inbound",
        label: "Community Inbound",
        stages: ["content_touch", "inbound_inquiry", "partner_matched", "handed_off"],
      },
    ],
    quickSkills: [
      { skill: "brand_content_drafting", label: "Draft a local brand reel" },
      { skill: "partner_referral_intake", label: "Onboard a referral partner" },
    ],
  },
  neon_safari: {
    slug: "neon_safari",
    label: "Neon Safari",
    shortLabel: "Neon Safari",
    tagline: "3D animal shorts engine",
    accent: "#10b981",
    airGapped: false,
    tracks: [
      {
        key: "shorts_pipeline",
        label: "Shorts Pipeline",
        stages: ["concept", "scripted", "rendered", "published", "bridged"],
      },
    ],
    quickSkills: [
      { skill: "shorts_script", label: "Script the next short" },
      { skill: "retention_analysis", label: "Diagnose retention drop" },
    ],
  },
  little_blueberry: {
    slug: "little_blueberry",
    label: "Little Blueberry",
    shortLabel: "Blueberry",
    tagline: "KDP auto-pipeline + QR flywheel",
    accent: "#6366f1",
    airGapped: false,
    tracks: [
      {
        key: "reader_flywheel",
        label: "Reader Flywheel",
        stages: ["qr_scan", "parent_optin", "launch_team", "repeat_buyer"],
      },
    ],
    quickSkills: [
      { skill: "kdp_book_production_pack", label: "Build the next KDP production pack" },
      { skill: "bonus_pack_funnel_and_kdp_seo", label: "Refresh the QR bonus funnel" },
    ],
  },
  bearded_apparel: {
    slug: "bearded_apparel",
    label: "Bearded Apparel",
    shortLabel: "Apparel",
    tagline: "Pre-launch niche & trend scout",
    accent: "#f97316",
    airGapped: false,
    tracks: [
      {
        key: "orders",
        label: "Orders (split-POD)",
        stages: ["paid", "routed", "in_production", "shipped", "delivered"],
      },
      {
        key: "drops",
        label: "Drops",
        stages: ["concept", "sampling", "launched", "sold_through"],
      },
    ],
    quickSkills: [
      { skill: "niche_and_trend_scout", label: "Run this week's niche radar" },
      { skill: "self_care_capsule_drop", label: "Sketch a capsule concept" },
    ],
  },
};

export const WORKSPACE_ORDER: WorkspaceSlug[] = [
  "centravity",
  "stoops_spokane",
  "neon_safari",
  "little_blueberry",
  "bearded_apparel",
];

const STAGE_LABELS: Record<string, string> = {
  beta_50: "Beta ($75)",
  full_mrr: "Full MRR",
  demo_noshow: "Demo No-Show",
  replied: "Replied",
  closed_lost: "Closed / Lost",
  qr_scan: "QR Scan",
  parent_optin: "Parent Opt-In",
};

export function humanize(value: string): string {
  return (
    STAGE_LABELS[value] ??
    value
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ")
  );
}
