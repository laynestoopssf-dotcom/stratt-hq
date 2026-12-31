"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldAlert, Zap } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { callStratt } from "@/lib/stratt/api";
import type {
  BlueberryOptinPayload,
  CalBookingPayload,
  LeadPayload,
  OutreachReplyPayload,
  PartnerIntakePayload,
  StripeMerchPayload,
} from "@/lib/schemas/webhooks";
import { WORKSPACES, humanize, type WorkspaceSlug } from "@/lib/workspaces";

type Json = Record<string, unknown>;

type Scenario = {
  id: string;
  label: string;
  detail: string;
  workspace: WorkspaceSlug;
  endpoint: string;
  expectStatus: 200 | 422;
  payload: () => unknown;
  summarize: (body: Json) => string;
};

const DEMO_EMAIL = "jordan.reyes@cascaderisk.example";

function tomorrowAt(hour: number) {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
}

const sla = (body: Json) => {
  const heartbeat = body.sla as { check_key?: string } | undefined;
  return heartbeat?.check_key ? `SLA ${heartbeat.check_key} healed` : "";
};

const SAMPLE_AGENCIES = [
  { agency: "Summit Ridge Insurance Group", contact: "Dana Whitfield", city: "Boise", state: "ID", site: "summitridge" },
  { agency: "Lakeshore Risk Advisors", contact: "Marcus Bell", city: "Madison", state: "WI", site: "lakeshorerisk" },
  { agency: "Red Mesa Insurance Partners", contact: "Alicia Romero", city: "Albuquerque", state: "NM", site: "redmesains" },
];

const SAMPLE_PAIN = [
  "Job post for two new producers; owner's LinkedIn mentions tracking production in a shared spreadsheet.",
  "Agency site lists 9 producers and a monthly sales contest run from a whiteboard photo on Facebook.",
  "Owner podcast quote: 'I find out on the 28th whether the month is lost.'",
];

const SCENARIOS: Scenario[] = [
  {
    id: "lead-scrape",
    label: "Scrape Qualified Agency Lead -> Auto-Draft Outreach",
    detail: "lead-ingest: enriched card + 3-step draft + Critic",
    workspace: "centravity",
    endpoint: "/api/webhooks/lead-ingest",
    expectStatus: 200,
    payload: (): LeadPayload => {
      const stamp = Date.now();
      const sample = SAMPLE_AGENCIES[stamp % SAMPLE_AGENCIES.length];
      return {
        agency_name: sample.agency,
        contact_name: sample.contact,
        // Resend's test sink: safe even when live sending is configured.
        contact_email: `delivered+${sample.site}-${stamp.toString(36)}@resend.dev`,
        website_url: `https://${sample.site}.example`,
        city: sample.city,
        state: sample.state,
        pain_signal: SAMPLE_PAIN[stamp % SAMPLE_PAIN.length],
        source: "simulator",
      };
    },
    summarize: (body) => {
      const result = (body.results as { stage?: string; drafting?: string }[] | undefined)?.[0];
      return result?.drafting === "queued"
        ? `Card at ${result.stage}. Supervisor drafting the 3-step sequence, then the Critic; watch Awaiting Layne.`
        : `Card at ${result?.stage}. Drafting ${result?.drafting ?? "skipped"}.`;
    },
  },
  {
    id: "checkout",
    label: "$74 Tee + Cedar Beard Oil Checkout",
    detail: "stripe-merch: split Printify / Supliful",
    workspace: "bearded_apparel",
    endpoint: "/api/webhooks/stripe-merch",
    expectStatus: 200,
    payload: (): StripeMerchPayload => ({
      order_id: `SIM-${Date.now().toString(36).toUpperCase()}`,
      customer_name: "Marcus Hale",
      amount_cents: 7400,
      items: [
        { sku: "TEE-SUAYA-BLK-L", title: "Show Up As You Are Tee", vendor_type: "printify", qty: 1 },
        { sku: "OIL-CEDAR-30", title: "Cedar & Smoke Beard Oil 30ml", vendor_type: "supliful", qty: 1 },
      ],
    }),
    summarize: (body) => {
      const printify = (body.printify_fulfillment as unknown[] | undefined)?.length ?? 0;
      const supliful = (body.supliful_fulfillment as unknown[] | undefined)?.length ?? 0;
      return `Printify ${printify} / Supliful ${supliful}. ${sla(body)}. Thank-you task queued for the Critic.`;
    },
  },
  {
    id: "demo-booked",
    label: "Cal.com Demo Booked",
    detail: "cal: BOOKING_CREATED -> demo_booked",
    workspace: "centravity",
    endpoint: "/api/webhooks/cal",
    expectStatus: 200,
    payload: (): CalBookingPayload => ({
      event: "BOOKING_CREATED",
      attendee_name: "Jordan Reyes",
      agency_name: "Cascade Risk Partners",
      email: DEMO_EMAIL,
      scheduled_at: tomorrowAt(10),
    }),
    summarize: (body) => {
      const suppressed = (body.suppressed_steps as number[] | undefined) ?? [];
      const outreach = suppressed.length ? ` Outreach step(s) ${suppressed.join(", ")} suppressed.` : "";
      return `Prospect at ${body.stage}.${outreach} ${sla(body)}. Pre-call brief queued.`;
    },
  },
  {
    id: "demo-noshow",
    label: "Cal.com Demo No-Show",
    detail: "cal: BOOKING_NO_SHOW -> demo_noshow",
    workspace: "centravity",
    endpoint: "/api/webhooks/cal",
    expectStatus: 200,
    payload: (): CalBookingPayload => ({
      event: "BOOKING_NO_SHOW",
      attendee_name: "Jordan Reyes",
      agency_name: "Cascade Risk Partners",
      email: DEMO_EMAIL,
      scheduled_at: tomorrowAt(10),
    }),
    summarize: (body) => `Prospect at ${body.stage}. ${sla(body)}. Reschedule follow-up queued.`,
  },
  {
    id: "outreach-reply",
    label: "Prospect Replies to Cold Outreach",
    detail: "outreach-reply: Gmail reply -> Replied + follow-ups stopped",
    workspace: "centravity",
    endpoint: "/api/webhooks/outreach-reply",
    expectStatus: 200,
    payload: (): OutreachReplyPayload => ({
      from_email: `Jordan Reyes <${DEMO_EMAIL}>`,
      subject: "Re: pacing between statements",
      snippet: "Hey Layne, Tuesday at 10am works. What do you need from me before the call?",
      message_id: `sim-${Date.now().toString(36)}`,
    }),
    summarize: (body) => {
      const deals = (body.deals as { from_stage: string; to_stage: string; suppressed_steps: number[] }[] | undefined) ?? [];
      if (!deals.length) return `Classified as ${body.kind}; no prospect card uses that address yet (run the Cal.com scenario first).`;
      const [deal] = deals;
      const stopped = deal.suppressed_steps.length ? ` Step(s) ${deal.suppressed_steps.join(", ")} suppressed.` : "";
      return `Classified as ${body.kind}: ${humanize(deal.from_stage)} -> ${humanize(deal.to_stage)}.${stopped}`;
    },
  },
  {
    id: "partner-referral",
    label: "Spokane Realtor Partner Referral",
    detail: "partner-intake: 4 public fields only",
    workspace: "stoops_spokane",
    endpoint: "/api/webhooks/partner-intake",
    expectStatus: 200,
    payload: (): PartnerIntakePayload => ({
      contact_name: "Dana K.",
      contact_channel: "phone",
      partner_name: "South Hill Realty Group",
      general_topic: "New homeowner welcome intro",
    }),
    summarize: (body) => `Warm referral card at ${body.stage}. ${sla(body)}.`,
  },
  {
    id: "air-gap-test",
    label: "Blocked PII Air-Gap Test",
    detail: "partner-intake with nested DOB / policy # / SSN",
    workspace: "stoops_spokane",
    endpoint: "/api/webhooks/partner-intake",
    expectStatus: 422,
    payload: () => ({
      contact_name: "Dana K.",
      contact_channel: "phone",
      partner_name: "South Hill Realty Group",
      general_topic: "Wants a quick home quote",
      details: { dob: "1988-04-12", current_policy: { policy_number: "HO-55-1234" } },
      notes: "SSN 123-45-6789",
    }),
    summarize: (body) => {
      const findings = ((body.error as { findings?: { path: string }[] } | undefined)?.findings ?? []).map(
        (finding) => finding.path,
      );
      return `Nothing stored. Blocked: ${findings.join(", ") || "unknown fields"}.`;
    },
  },
  {
    id: "blueberry-optin",
    label: "Color Your Friends QR Bonus Opt-In",
    detail: "blueberry-optin: reader flywheel",
    workspace: "little_blueberry",
    endpoint: "/api/webhooks/blueberry-optin",
    expectStatus: 200,
    payload: (): BlueberryOptinPayload => ({
      first_name: "Priya",
      book_slug: "color-your-friends",
      bonus_pack_id: "cyf-coloring-pack-01",
    }),
    summarize: (body) => `Flywheel card at ${body.stage}, ${body.optin_count} opt-in(s). ${sla(body)}.`,
  },
];

/** Owner-only: fires sample payloads through the real webhook routes using the browser session (no secrets). */
export function WebhookSimulator() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function fire(scenario: Scenario) {
    setRunning(scenario.id);
    const result = await callStratt<Json>(scenario.endpoint, scenario.payload());
    setRunning(null);

    const body = (result.ok ? result.data : result.body) as Json | null;
    if (result.status === scenario.expectStatus && body) {
      toast({
        kind: "success",
        title:
          scenario.expectStatus === 422
            ? "Air-gap wall held: 422 rejected"
            : `${scenario.label}: 200 OK`,
        body: scenario.summarize(body),
      });
      return;
    }
    toast({
      kind: "error",
      title: `${scenario.label}: HTTP ${result.status || "network error"}`,
      body: result.ok ? `Expected ${scenario.expectStatus}.` : result.message,
    });
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label="Simulate webhook"
        className="flex h-11 w-11 items-center justify-center gap-2 rounded-md text-ink-dim transition hover:border-signal-gold/50 hover:text-signal-gold md:h-auto md:w-auto md:border md:border-line md:px-3 md:py-1.5 md:text-xs"
      >
        {running ? <Loader2 className="h-4 w-4 animate-spin md:h-3.5 md:w-3.5" /> : <Zap className="h-4 w-4 md:h-3.5 md:w-3.5" />}
        <span className="hidden xl:inline">Simulate Webhook</span>
      </button>

      {open && (
        <div className="fixed inset-x-2 top-[calc(env(safe-area-inset-top)+3.75rem)] z-50 max-h-[70dvh] overflow-y-auto rounded-lg border border-line bg-panel p-1.5 shadow-2xl shadow-black/60 animate-fade-in sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-80">
          <p className="px-2 pb-1.5 pt-1 font-mono text-[10px] uppercase tracking-wider text-ink-faint">
            Fires through live /api/webhooks/* as owner
          </p>
          {SCENARIOS.map((scenario) => {
            const accent = WORKSPACES[scenario.workspace].accent;
            return (
              <button
                key={scenario.id}
                type="button"
                disabled={running !== null}
                onClick={() => fire(scenario)}
                className="flex w-full items-start gap-2.5 rounded-md px-2 py-3 text-left sm:py-2 transition hover:bg-panel-raised disabled:opacity-50"
              >
                {scenario.expectStatus === 422 ? (
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal-gold" />
                ) : (
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: accent }} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-xs text-ink">{scenario.label}</span>
                  <span className="block font-mono text-[10px] text-ink-faint">{scenario.detail}</span>
                </span>
                {running === scenario.id ? (
                  <Loader2 className="mt-0.5 h-3.5 w-3.5 animate-spin text-ink-faint" />
                ) : (
                  <span className="font-mono text-[10px]" style={{ color: scenario.expectStatus === 422 ? "#f59e0b" : accent }}>
                    {scenario.expectStatus}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
