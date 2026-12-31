import type { Tables } from "@/types/database";

/** Pure per-venture KPI math for /analytics. Inputs are RLS-scoped rows already in the browser. */

type Deal = Tables<"pipeline_deals">;
type Task = Tables<"task_queue">;

const DAY_MS = 86_400_000;

function meta(deal: Deal): Record<string, unknown> {
  return deal.metadata && typeof deal.metadata === "object" && !Array.isArray(deal.metadata)
    ? (deal.metadata as Record<string, unknown>)
    : {};
}

function metaNumber(deal: Deal, key: string): number | null {
  const value = meta(deal)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const countStage = (deals: Deal[], stages: string[]) => deals.filter((deal) => stages.includes(deal.stage)).length;
const sumValue = (deals: Deal[]) => deals.reduce((sum, deal) => sum + deal.value_cents, 0);
const ratio = (numerator: number, denominator: number) => (denominator > 0 ? numerator / denominator : null);

export function centravityMetrics(deals: Deal[]) {
  const saas = deals.filter((deal) => deal.workspace_id === "centravity" && deal.track === "saas_pipeline");
  const beta = saas.filter((deal) => deal.stage === "beta_50");
  const full = saas.filter((deal) => deal.stage === "full_mrr");
  const demoOrLater = countStage(saas, ["demo_booked", "demo_noshow", "beta_50", "full_mrr"]);
  const open = saas.filter((deal) => ["enriched", "sequence_active", "replied", "demo_booked", "demo_noshow"].includes(deal.stage));
  return {
    replied: countStage(saas, ["replied"]),
    lost: countStage(saas, ["closed_lost"]),
    betaMrrCents: sumValue(beta),
    fullMrrCents: sumValue(full),
    betaSeats: beta.length,
    fullSeats: full.length,
    demoToBeta: ratio(beta.length + full.length, demoOrLater),
    demos: demoOrLater,
    pipelineCents: sumValue(open),
    openDeals: open.length,
  };
}

export function littleBlueberryFunnel(deals: Deal[]) {
  const flywheel = deals.filter((deal) => deal.workspace_id === "little_blueberry" && deal.track === "reader_flywheel");
  const sized = (stage: string, key: string) =>
    flywheel.filter((deal) => deal.stage === stage).reduce((sum, deal) => sum + (metaNumber(deal, key) ?? metaNumber(deal, "cohort_size") ?? 1), 0);
  return {
    qrScans: sized("qr_scan", "scan_count"),
    optIns: sized("parent_optin", "optin_count"),
    launchTeam: sized("launch_team", "member_count"),
    repeatBuyers: sized("repeat_buyer", "buyer_count"),
  };
}

export function neonMetrics(deals: Deal[], tasks: Task[], now: number | null) {
  const shorts = deals.filter((deal) => deal.workspace_id === "neon_safari" && deal.track === "shorts_pipeline");
  const published = shorts.filter((deal) => deal.stage === "published" || deal.stage === "bridged");
  const bridged = shorts.filter((deal) => deal.stage === "bridged");
  const views = published.reduce((sum, deal) => sum + (metaNumber(deal, "views") ?? 0), 0);
  const bridgeViews = bridged.reduce((sum, deal) => sum + (metaNumber(deal, "views") ?? 0), 0);
  const clicks = bridged.reduce((sum, deal) => sum + (metaNumber(deal, "bridge_clicks") ?? 0), 0);
  const recent = (deal: Deal) => now !== null && now - Date.parse(deal.last_activity_at) <= 30 * DAY_MS;
  const neonTasks = tasks.filter((task) => task.workspace_id === "neon_safari");
  return {
    drafted: countStage(shorts, ["concept", "scripted", "rendered"]),
    published: published.length,
    published30d: published.filter(recent).length,
    bridged: bridged.length,
    views,
    clicks,
    bridgeCtr: ratio(clicks, bridgeViews),
    missionsApproved: neonTasks.filter((task) => task.status === "approved").length,
    missionsTotal: neonTasks.length,
  };
}

export type ScoutCard = { id: string; status: string; angle: string; bestMargin: number | null; bundles: number; passing: number };

export function apparelMetrics(deals: Deal[], tasks: Task[], marginFloorPct = 60) {
  const orders = deals.filter((deal) => deal.workspace_id === "bearded_apparel" && deal.track === "orders");
  const scouts: ScoutCard[] = tasks
    .filter((task) => task.workspace_id === "bearded_apparel" && task.skill_name === "niche_and_trend_scout")
    .map((task) => {
      const payload = (task.draft_payload ?? {}) as Record<string, unknown>;
      const bundles = Array.isArray(payload.test_sku_pairing) ? payload.test_sku_pairing.map(String) : [];
      const margins = bundles
        .map((bundle) => [...bundle.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].at(-1)?.[1])
        .filter((value): value is string => Boolean(value))
        .map(Number);
      return {
        id: task.id,
        status: task.status,
        angle: typeof payload.sub_niche_angle === "string" ? payload.sub_niche_angle : task.title,
        bestMargin: margins.length ? Math.max(...margins) : null,
        bundles: bundles.length,
        passing: margins.filter((margin) => margin >= marginFloorPct).length,
      };
    });
  return {
    orders: orders.length,
    gmvCents: sumValue(orders),
    drops: deals.filter((deal) => deal.workspace_id === "bearded_apparel" && deal.track === "drops").length,
    scouts,
  };
}

/** Air-gapped: counts by stage only. Names, contacts, and topics never leave the pipeline table. */
export function stoopsMetrics(deals: Deal[]) {
  const partner = deals.filter((deal) => deal.workspace_id === "stoops_spokane" && deal.track === "partner_referral");
  const stages = ["partner_intake", "partner_qualified", "referral_sent", "handoff_complete"].map((stage) => ({
    stage,
    count: countStage(partner, [stage]),
  }));
  return {
    stages,
    partners: partner.length,
    referrals: partner.reduce((sum, deal) => sum + (metaNumber(deal, "referral_count") ?? 0), 0),
    handoffs: countStage(partner, ["handoff_complete"]),
    community: deals.filter((deal) => deal.workspace_id === "stoops_spokane" && deal.track === "community_inbound").length,
  };
}
