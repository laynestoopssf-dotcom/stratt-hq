"use client";

import { useState } from "react";
import { Calculator } from "lucide-react";
import { Badge } from "@/components/ui/Badge";

/** Bearded Apparel wiki floor: every bundle must clear 60% net margin after fulfillment and Stripe. */
const MARGIN_FLOOR = 0.6;
const STRIPE_RATE = 0.029;
const STRIPE_FIXED = 0.3;

const FIELDS = [
  { key: "retail", label: "Bundle retail", hint: "customer pays" },
  { key: "printify", label: "Printify blank + print", hint: "per garment" },
  { key: "printifyShip", label: "Printify shipping", hint: "to customer" },
  { key: "supliful", label: "Supliful unit", hint: "grooming SKU" },
  { key: "suplifulShip", label: "Supliful shipping", hint: "to customer" },
] as const;

type Key = (typeof FIELDS)[number]["key"];

const money = (value: number) => `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(2)}`;

/** Printify + Supliful bundle margin: retail - blanks/print - Supliful unit - both shipments - Stripe 2.9% + $0.30. */
export function MarginCalculator() {
  const [values, setValues] = useState<Record<Key, string>>({
    retail: "68",
    printify: "13.50",
    printifyShip: "4.75",
    supliful: "7.80",
    suplifulShip: "4.50",
  });
  const n = (key: Key) => Math.max(0, Number(values[key]) || 0);

  const retail = n("retail");
  const fulfillment = n("printify") + n("printifyShip") + n("supliful") + n("suplifulShip");
  const stripe = retail > 0 ? retail * STRIPE_RATE + STRIPE_FIXED : 0;
  const net = retail - fulfillment - stripe;
  const margin = retail > 0 ? net / retail : 0;
  const floorPrice = (fulfillment + STRIPE_FIXED) / (1 - STRIPE_RATE - MARGIN_FLOOR);
  const pass = margin >= MARGIN_FLOOR;
  const segments = retail > 0
    ? [
        { label: "Printify", value: n("printify") + n("printifyShip"), color: "#6366f1" },
        { label: "Supliful", value: n("supliful") + n("suplifulShip"), color: "#06b6d4" },
        { label: "Stripe", value: stripe, color: "#f59e0b" },
        { label: "Net", value: Math.max(0, net), color: "#10b981" },
      ]
    : [];

  return (
    <div className="rounded-lg border border-line bg-obsidian/50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Calculator className="h-4 w-4 text-signal-orange" />
        <span className="text-xs font-medium text-ink">Printify + Supliful bundle margin</span>
        <Badge color={pass ? "#10b981" : "#ef4444"} className="ml-auto">
          {(margin * 100).toFixed(1)}% net
        </Badge>
      </div>
      <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-3">
        {FIELDS.map((field) => (
          <label key={field.key} className="space-y-0.5 text-[10px] text-ink-faint">
            <span className="block">
              {field.label} <span className="text-ink-faint/70">· {field.hint}</span>
            </span>
            <span className="flex items-center rounded-md border border-line bg-obsidian focus-within:border-signal-cyan/50">
              <span className="pl-2 text-xs text-ink-faint">$</span>
              <input
                inputMode="decimal"
                value={values[field.key]}
                onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                className="w-full bg-transparent px-1.5 py-2 text-base text-ink outline-none md:py-1 md:text-xs"
              />
            </span>
          </label>
        ))}
        <div className="space-y-0.5 text-[10px] text-ink-faint">
          <span className="block">Stripe fees · 2.9% + $0.30</span>
          <span className="block rounded-md border border-line px-2 py-2 font-mono text-xs text-ink-dim md:py-1">{money(stripe)}</span>
        </div>
      </div>

      {segments.length > 0 && (
        <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-obsidian" aria-hidden>
          {segments.map((segment) => (
            <div key={segment.label} style={{ width: `${(segment.value / retail) * 100}%`, backgroundColor: segment.color }} />
          ))}
        </div>
      )}
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] sm:grid-cols-4">
        <div>
          <dt className="text-ink-faint">fulfillment</dt>
          <dd className="text-ink-dim">{money(fulfillment)}</dd>
        </div>
        <div>
          <dt className="text-ink-faint">net / bundle</dt>
          <dd className={net >= 0 ? "text-signal-emerald" : "text-signal-crimson"}>{money(net)}</dd>
        </div>
        <div>
          <dt className="text-ink-faint">60% floor price</dt>
          <dd className="text-ink-dim">{Number.isFinite(floorPrice) ? money(floorPrice) : "-"}</dd>
        </div>
        <div>
          <dt className="text-ink-faint">verdict</dt>
          <dd className={pass ? "text-signal-emerald" : "text-signal-crimson"}>{pass ? "clears floor" : "below floor"}</dd>
        </div>
      </dl>
    </div>
  );
}
