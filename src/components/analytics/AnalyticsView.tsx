"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BarChart3, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { summarizeRoyalties } from "@/lib/analytics/royalties";
import {
  apparelMetrics,
  centravityMetrics,
  littleBlueberryFunnel,
  neonMetrics,
  stoopsMetrics,
} from "@/lib/analytics/scoreboard";
import { formatCents, formatRate } from "@/lib/format";
import { WORKSPACES, humanize, type WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";
import { MarginCalculator } from "./MarginCalculator";
import { RoyaltyImporter } from "./RoyaltyImporter";

type Heartbeat = Tables<"sla_heartbeats">;

const usd = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CHART_PX = 104;
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function ageLabel(iso: string | null, now: number | null) {
  if (!iso || now === null) return "-";
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 2880) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0 rounded-md border border-line bg-obsidian/50 p-2">
      <p className="truncate font-mono text-[10px] uppercase tracking-wider text-ink-faint">{label}</p>
      <p className="truncate text-lg font-semibold tabular-nums" style={{ color: tone ?? "#e6edf7" }}>
        {value}
      </p>
      {sub && <p className="truncate text-[10px] text-ink-dim">{sub}</p>}
    </div>
  );
}

function VentureCard({
  slug,
  heartbeats,
  now,
  className = "",
  children,
}: {
  slug: WorkspaceSlug;
  heartbeats: Heartbeat[];
  now: number | null;
  className?: string;
  children: ReactNode;
}) {
  const workspace = WORKSPACES[slug];
  return (
    <section className={`min-w-0 rounded-lg border border-line bg-panel p-3 ${className}`} style={{ boxShadow: `inset 0 2px 0 ${workspace.accent}` }}>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspace.accent }} />
        <h2 className="text-sm font-semibold text-ink">{workspace.label}</h2>
        {workspace.airGapped && <Badge color="#f59e0b">air-gap</Badge>}
        <div className="ml-auto flex flex-wrap gap-1">
          {heartbeats.map((beat) => (
            <span
              key={beat.id}
              title={`${humanize(beat.check_key)} · budget ${beat.threshold_minutes}m`}
              className={`rounded border px-1.5 py-0.5 font-mono text-[9px] ${
                beat.status === "breached"
                  ? "border-signal-crimson/50 bg-signal-crimson/10 text-signal-crimson"
                  : "border-signal-emerald/40 bg-signal-emerald/5 text-signal-emerald"
              }`}
            >
              {beat.status === "breached" ? "SLA breached" : "SLA ok"} · {ageLabel(beat.last_pass_at, now)}
            </span>
          ))}
        </div>
      </header>
      {children}
    </section>
  );
}

export function AnalyticsView() {
  const { rows: deals, loading } = useRealtimeTable("pipeline_deals", { orderBy: "updated_at" });
  const { rows: heartbeats } = useRealtimeTable("sla_heartbeats", { orderBy: "check_key", ascending: true });
  const { rows: tasks } = useRealtimeTable("task_queue", { orderBy: "updated_at" });
  const { rows: royalties } = useRealtimeTable("kdp_royalty_entries", { orderBy: "report_month", ascending: true });

  /** Null until mounted: reading the clock during prerender would freeze it into the static shell. */
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const frame = requestAnimationFrame(tick);
    const timer = setInterval(tick, 60_000);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, []);

  const beatsFor = (slug: WorkspaceSlug) => heartbeats.filter((beat) => beat.workspace_id === slug);
  const centravity = centravityMetrics(deals);
  const funnel = littleBlueberryFunnel(deals);
  const royalty = useMemo(() => summarizeRoyalties(royalties), [royalties]);
  const neon = neonMetrics(deals, tasks, now);
  const apparel = apparelMetrics(deals, tasks);
  const stoops = stoopsMetrics(deals);
  const stoopsBeats = beatsFor("stoops_spokane");

  const mrrTotal = centravity.betaMrrCents + centravity.fullMrrCents;
  const recentMonths = royalty.months.slice(-12);
  const peak = Math.max(1, ...recentMonths.map((month) => month.settledUsd + month.estimatedUsd));
  const stagePeak = Math.max(1, ...stoops.stages.map((stage) => stage.count));

  return (
    <div className="mx-auto max-w-[1600px]">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <BarChart3 className="h-4 w-4 text-signal-cyan" />
        <h1 className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-ink">Cross-Venture Analytics</h1>
        <span className="font-mono text-[10px] text-ink-faint">{loading ? "syncing" : "live"}</span>
        <p className="basis-full text-xs text-ink-dim sm:ml-auto sm:basis-auto">5-venture KPI scoreboard · realtime from the control plane</p>
      </header>

      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <VentureCard slug="centravity" heartbeats={beatsFor("centravity")} now={now}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Kpi label="Beta MRR" value={formatCents(centravity.betaMrrCents)} sub={`${centravity.betaSeats} beta seat(s) · $75/mo`} tone="#06b6d4" />
            <Kpi label="Full MRR" value={formatCents(centravity.fullMrrCents)} sub={`${centravity.fullSeats} full plan(s)`} tone="#10b981" />
            <Kpi label="Demo → beta" value={formatRate(centravity.demoToBeta)} sub={`${centravity.demos} reached demo`} />
            <Kpi label="Active pipeline" value={formatCents(centravity.pipelineCents)} sub={`${centravity.openDeals} open · ${centravity.replied} replied · ${centravity.lost} lost`} />
          </div>
          <div className="mt-3">
            <div className="mb-1 flex justify-between font-mono text-[10px] text-ink-faint">
              <span>MRR mix · beta vs full</span>
              <span>{formatCents(mrrTotal)}/mo</span>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-obsidian">
              <div className="bg-signal-cyan" style={{ width: `${mrrTotal ? (centravity.betaMrrCents / mrrTotal) * 100 : 0}%` }} />
              <div className="bg-signal-emerald" style={{ width: `${mrrTotal ? (centravity.fullMrrCents / mrrTotal) * 100 : 0}%` }} />
            </div>
          </div>
        </VentureCard>

        <VentureCard slug="neon_safari" heartbeats={beatsFor("neon_safari")} now={now}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Kpi label="Published" value={neon.published} sub={`${neon.published30d} in last 30d`} tone="#a855f7" />
            <Kpi label="In draft" value={neon.drafted} sub="concept → rendered" />
            <Kpi label="Bridged" value={neon.bridged} sub={`${compact.format(neon.clicks)} bridge clicks · CTR ${formatRate(neon.bridgeCtr)}`} />
            <Kpi label="Missions shipped" value={`${neon.missionsApproved}/${neon.missionsTotal}`} sub={`${compact.format(neon.views)} views on published`} />
          </div>
        </VentureCard>

        <VentureCard slug="little_blueberry" heartbeats={beatsFor("little_blueberry")} now={now} className="lg:col-span-2 2xl:col-span-1 2xl:row-span-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-2">
            <Kpi label="Settled royalties" value={usd(royalty.settledUsd)} sub={`≈ USD · ${royalty.titles} title(s)`} tone="#10b981" />
            <Kpi label="Estimated (unsettled)" value={usd(royalty.estimatedUsd)} sub={`${royalty.estimatedUnits} unpaid units x trailing rate`} tone="#f59e0b" />
            <Kpi label="Net units" value={royalty.netUnits.toLocaleString("en-US")} sub={royalty.kenpRead ? `${compact.format(royalty.kenpRead)} KENP read` : "paperback"} />
            <Kpi
              label="Unit → QR opt-in"
              value={formatRate(royalty.netUnits ? funnel.optIns / royalty.netUnits : null)}
              sub={`${funnel.optIns} opt-ins · ${funnel.qrScans} scans`}
              tone="#3b82f6"
            />
          </div>

          <div className="mt-3">
            <div className="mb-1 flex justify-between font-mono text-[10px] text-ink-faint">
              <span>Royalties by month (≈ USD, static FX)</span>
              <span className="flex gap-2">
                <span className="text-signal-emerald">■ settled</span>
                <span className="text-signal-gold">■ estimated</span>
              </span>
            </div>
            {recentMonths.length ? (
              <div className="flex items-end gap-1" role="img" aria-label="Monthly KDP royalties">
                {recentMonths.map((month) => (
                  <div
                    key={month.month}
                    className="flex min-w-0 flex-1 flex-col items-center gap-1"
                    title={`${month.month}: ${usd(month.settledUsd)} settled, ${usd(month.estimatedUsd)} estimated, ${month.units} units`}
                  >
                    <span className="font-mono text-[9px] text-ink-dim">${Math.round(month.settledUsd + month.estimatedUsd)}</span>
                    <div className="flex w-full flex-col justify-end" style={{ height: CHART_PX }}>
                      <div className="w-full rounded-t-sm bg-signal-gold/70" style={{ height: (month.estimatedUsd / peak) * CHART_PX }} />
                      <div className="w-full bg-signal-emerald" style={{ height: (month.settledUsd / peak) * CHART_PX }} />
                    </div>
                    <span className="font-mono text-[9px] text-ink-faint">{month.month.slice(2).replace("-", "/")}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-ink-faint">No royalty lines yet. Import a KDP report below.</p>
            )}
            {royalty.marketplaces.length > 0 && (
              <p className="mt-2 font-mono text-[10px] text-ink-dim">
                {royalty.marketplaces.map((market) => `${market.marketplace} ${usd(market.usd)} (${market.units}u)`).join(" · ")}
              </p>
            )}
            {royalty.unknownCurrencies.length > 0 && (
              <p className="mt-1 text-[10px] text-signal-gold">No FX rate for {royalty.unknownCurrencies.join(", ")}: excluded from ≈ USD totals.</p>
            )}
          </div>
          <div className="mt-3">
            <RoyaltyImporter />
          </div>
        </VentureCard>

        <VentureCard slug="bearded_apparel" heartbeats={beatsFor("bearded_apparel")} now={now}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Kpi label="Niche scouts" value={apparel.scouts.length} sub={`${apparel.scouts.filter((scout) => scout.status === "approved").length} approved`} tone="#f97316" />
            <Kpi
              label="Best bundle margin"
              value={(() => {
                const best = Math.max(-1, ...apparel.scouts.map((scout) => scout.bestMargin ?? -1));
                return best >= 0 ? `${best}%` : "-";
              })()}
              sub="from scout SKU math (est.)"
            />
            <Kpi label="Bundles ≥ 60%" value={`${apparel.scouts.reduce((sum, scout) => sum + scout.passing, 0)}/${apparel.scouts.reduce((sum, scout) => sum + scout.bundles, 0)}`} sub="wiki margin floor" />
            <Kpi label="Orders (sim)" value={apparel.orders} sub={`${formatCents(apparel.gmvCents)} GMV · ${apparel.drops} drop(s)`} />
          </div>
          {apparel.scouts.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {apparel.scouts.slice(0, 3).map((scout) => (
                <li key={scout.id} className="flex items-start gap-2 rounded-md border border-line bg-obsidian/40 p-2">
                  <Badge color={scout.status === "approved" ? "#10b981" : scout.status === "awaiting_layne" ? "#f59e0b" : "#56627a"}>{humanize(scout.status)}</Badge>
                  <p className="line-clamp-2 min-w-0 flex-1 text-[11px] text-ink-dim">{scout.angle}</p>
                  {scout.bestMargin !== null && <span className="font-mono text-[11px] text-signal-orange">{scout.bestMargin}%</span>}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <MarginCalculator />
          </div>
        </VentureCard>

        <VentureCard slug="stoops_spokane" heartbeats={stoopsBeats} now={now}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Kpi label="Partners in track" value={stoops.partners} sub="partner referral" tone="#f59e0b" />
            <Kpi label="Referral volume" value={stoops.referrals} sub="partner-reported count" />
            <Kpi label="Warm handoffs" value={stoops.handoffs} sub="tracking stops at handoff" />
            <Kpi
              label="Intake SLA"
              value={stoopsBeats.some((beat) => beat.status === "breached") ? "Breached" : "Healthy"}
              sub={`${stoopsBeats.length} check(s) · ${stoops.community} community inbound`}
              tone={stoopsBeats.some((beat) => beat.status === "breached") ? "#ef4444" : "#10b981"}
            />
          </div>
          <ul className="mt-3 space-y-1">
            {stoops.stages.map((stage) => (
              <li key={stage.stage} className="flex items-center gap-2 text-[11px]">
                <span className="w-32 shrink-0 text-ink-dim">{humanize(stage.stage)}</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-obsidian">
                  <span className="block h-full rounded-full bg-signal-gold" style={{ width: `${(stage.count / stagePeak) * 100}%` }} />
                </span>
                <span className="w-6 text-right font-mono text-ink">{stage.count}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 flex items-center gap-1.5 text-[10px] text-ink-faint">
            <ShieldAlert className="h-3 w-3 text-signal-gold" />
            Air-gap: aggregate counts only. No partner names, contacts, policyholder PII, or carrier data are shown or stored.
          </p>
        </VentureCard>
      </div>
    </div>
  );
}
