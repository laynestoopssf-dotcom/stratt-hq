import type { Tables } from "@/types/database";

export type RoyaltyEntry = Tables<"kdp_royalty_entries">;

/** Static approximate FX for an at-a-glance USD figure; settled payouts in each currency stay authoritative. */
export const FX_TO_USD: Record<string, number> = {
  USD: 1,
  CAD: 0.73,
  GBP: 1.27,
  EUR: 1.08,
  AUD: 0.66,
  JPY: 0.0067,
  INR: 0.012,
  MXN: 0.058,
  BRL: 0.19,
  PLN: 0.25,
  SEK: 0.095,
};

export const MARKETPLACE_CURRENCY: Record<string, string> = {
  "amazon.com": "USD",
  "amazon.ca": "CAD",
  "amazon.co.uk": "GBP",
  "amazon.de": "EUR",
  "amazon.fr": "EUR",
  "amazon.it": "EUR",
  "amazon.es": "EUR",
  "amazon.nl": "EUR",
  "amazon.com.au": "AUD",
  "amazon.co.jp": "JPY",
  "amazon.in": "INR",
  "amazon.com.mx": "MXN",
  "amazon.com.br": "BRL",
  "amazon.pl": "PLN",
  "amazon.se": "SEK",
};

export function toUsd(amount: number, currency: string) {
  return amount * (FX_TO_USD[currency] ?? 0);
}

export type RoyaltyMonth = { month: string; settledUsd: number; estimatedUsd: number; units: number };

export type RoyaltySummary = {
  settledUsd: number;
  estimatedUsd: number;
  netUnits: number;
  estimatedUnits: number;
  kenpRead: number;
  titles: number;
  months: RoyaltyMonth[];
  marketplaces: { marketplace: string; usd: number; units: number }[];
  unknownCurrencies: string[];
};

/**
 * Settled = report lines with a royalty amount. A month/title/format/marketplace group with only zero-royalty lines
 * (Orders report, not yet paid) is "estimated": units x that title's trailing USD royalty per unit. Once the settled
 * line for that group lands, the estimate drops out, so units are never counted twice.
 */
export function summarizeRoyalties(rows: RoyaltyEntry[]): RoyaltySummary {
  const groups = new Map<string, RoyaltyEntry[]>();
  for (const row of rows) {
    const key = [row.report_month, row.title, row.asin ?? "", row.format, row.marketplace].join("|");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const perUnit = new Map<string, { usd: number; units: number }>();
  const addRate = (key: string, usd: number, units: number) => {
    const current = perUnit.get(key) ?? { usd: 0, units: 0 };
    perUnit.set(key, { usd: current.usd + usd, units: current.units + units });
  };
  const unknown = new Set<string>();
  for (const group of groups.values()) {
    if (!group.some((row) => Number(row.royalty_amount) !== 0)) continue;
    for (const row of group) {
      if (!(row.currency in FX_TO_USD)) unknown.add(row.currency);
      const usd = toUsd(Number(row.royalty_amount), row.currency);
      addRate(`${row.title}|${row.format}|${row.marketplace}`, usd, row.net_units);
      addRate(`${row.title}|${row.format}`, usd, row.net_units);
    }
  }
  const rateFor = (row: RoyaltyEntry) => {
    for (const key of [`${row.title}|${row.format}|${row.marketplace}`, `${row.title}|${row.format}`]) {
      const rate = perUnit.get(key);
      if (rate && rate.units > 0) return rate.usd / rate.units;
    }
    return 0;
  };

  const months = new Map<string, RoyaltyMonth>();
  const marketplaces = new Map<string, { usd: number; units: number }>();
  const summary = { settledUsd: 0, estimatedUsd: 0, netUnits: 0, estimatedUnits: 0, kenpRead: 0 };

  for (const group of groups.values()) {
    const settled = group.some((row) => Number(row.royalty_amount) !== 0);
    for (const row of group) {
      const month = months.get(row.report_month) ?? { month: row.report_month, settledUsd: 0, estimatedUsd: 0, units: 0 };
      const market = marketplaces.get(row.marketplace) ?? { usd: 0, units: 0 };
      const usd = settled ? toUsd(Number(row.royalty_amount), row.currency) : row.net_units * rateFor(row);
      if (settled) {
        summary.settledUsd += usd;
        month.settledUsd += usd;
      } else {
        summary.estimatedUsd += usd;
        summary.estimatedUnits += row.net_units;
        month.estimatedUsd += usd;
      }
      summary.netUnits += row.net_units;
      summary.kenpRead += row.kenp_read;
      month.units += row.net_units;
      market.usd += usd;
      market.units += row.net_units;
      months.set(row.report_month, month);
      marketplaces.set(row.marketplace, market);
    }
  }

  return {
    ...summary,
    titles: new Set(rows.map((row) => row.title)).size,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    marketplaces: [...marketplaces.entries()]
      .map(([marketplace, value]) => ({ marketplace, ...value }))
      .sort((a, b) => b.usd - a.usd),
    unknownCurrencies: [...unknown],
  };
}
