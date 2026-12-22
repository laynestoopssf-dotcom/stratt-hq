import type { TablesInsert } from "@/types/database";
import { MARKETPLACE_CURRENCY } from "./royalties";

/** Browser-side KDP report parser (.csv / .xlsx via SheetJS) producing deduplicating royalty rows. */

export type ImportRow = Required<
  Pick<
    TablesInsert<"kdp_royalty_entries">,
    "report_month" | "title" | "asin" | "format" | "marketplace" | "net_units" | "kenp_read" | "currency" | "royalty_amount" | "row_hash"
  >
>;

export type ParseResult = { rows: ImportRow[]; sheets: string[]; skipped: number; warnings: string[] };

type Column = "month" | "title" | "asin" | "marketplace" | "format" | "units" | "kenp" | "currency" | "royalty";

const norm = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");

function matchColumn(header: string): Column | null {
  if (!header) return null;
  if (/royalty date|order date|^date$|^month$|^period$|report month/.test(header)) return "month";
  if (/^title$|^book title$/.test(header)) return "title";
  if (/asin|isbn/.test(header)) return "asin";
  if (/marketplace|^store$/.test(header)) return "marketplace";
  if (/^format$|transaction type ?\/ ?format|^binding$|^book format$/.test(header)) return "format";
  if (/kenp/.test(header)) return "kenp";
  if (/net units sold|paid units|^net units$/.test(header)) return "units";
  if (/^currency$/.test(header)) return "currency";
  if (/royalty/.test(header) && !/date|type|rate|%/.test(header)) return "royalty";
  return null;
}

/** Units columns in priority order: net beats gross ("Units Sold") when both exist. */
function unitsFallback(header: string) {
  return /^units sold$|^units$/.test(header);
}

function toMonth(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const date = new Date(Math.round((value - 25569) * 86400 * 1000));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  const text = String(value ?? "").trim();
  const iso = /(20\d{2})[-/.](1[0-2]|0?[1-9])(?!\d)/.exec(text);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}`;
  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    const date = new Date(parsed);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }
  return null;
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  const cleaned = String(value ?? "").replace(/[^0-9.,-]/g, "");
  const normalized = /,\d{2}$/.test(cleaned) && !cleaned.includes(".") ? cleaned.replace(",", ".") : cleaned.replace(/,/g, "");
  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
}

function toFormat(value: unknown, sheetName: string): string {
  const text = `${norm(value)} ${norm(sheetName)}`;
  if (/hardcover/.test(text)) return "Hardcover";
  if (/ebook|kindle|kenp|kdp select|kindle unlimited/.test(text)) return "eBook";
  return "Paperback";
}

function toMarketplace(value: unknown) {
  const text = String(value ?? "").trim();
  if (!text) return "Amazon.com";
  const lower = text.toLowerCase();
  return lower.startsWith("amazon.") ? `Amazon.${lower.slice(7)}` : text;
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Must match the SQL seed in migration 007: sha256("month|title|asin|format|marketplace|currency|units|kenp|royalty#n"),
 * where n is the occurrence index of an identical line inside one import (KDP repeats lines per royalty type).
 */
export function rowHashKey(row: Omit<ImportRow, "row_hash">) {
  return [
    row.report_month,
    row.title,
    row.asin ?? "",
    row.format,
    row.marketplace,
    row.currency,
    row.net_units,
    row.kenp_read,
    row.royalty_amount.toFixed(2),
  ].join("|");
}

export function monthFromFileName(name: string) {
  const match = /(20\d{2})[-_ .]?(0[1-9]|1[0-2])(?!\d)/.exec(name);
  return match ? `${match[1]}-${match[2]}` : null;
}

export async function parseKdpReport(data: ArrayBuffer, fileName: string, fallbackMonth: string | null): Promise<ParseResult> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(data, { type: "array", cellDates: true });
  const fileMonth = monthFromFileName(fileName) ?? fallbackMonth;
  const warnings: string[] = [];
  const sheets: string[] = [];
  const draft: Omit<ImportRow, "row_hash">[] = [];
  let skipped = 0;

  for (const sheetName of workbook.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], { header: 1, raw: true, defval: null });
    const headerIndex = grid.slice(0, 25).findIndex((row) => {
      const columns = row.map((cell) => matchColumn(norm(cell)));
      return columns.includes("title") && (columns.includes("royalty") || columns.includes("units") || columns.includes("kenp") || row.some((cell) => unitsFallback(norm(cell))));
    });
    if (headerIndex < 0) continue;

    const headers = grid[headerIndex].map((cell) => norm(cell));
    const index: Partial<Record<Column, number>> = {};
    headers.forEach((header, column) => {
      const kind = matchColumn(header);
      if (kind && index[kind] === undefined) index[kind] = column;
    });
    if (index.units === undefined) {
      const fallback = headers.findIndex(unitsFallback);
      if (fallback >= 0) index.units = fallback;
    }
    sheets.push(sheetName);

    for (const line of grid.slice(headerIndex + 1)) {
      const cell = (kind: Column) => (index[kind] === undefined ? null : line[index[kind]!]);
      const title = String(cell("title") ?? "").trim();
      if (!title || /^total/i.test(title)) {
        if (line.some((value) => value !== null && value !== "")) skipped += 1;
        continue;
      }
      const month = toMonth(cell("month")) ?? fileMonth;
      if (!month) {
        skipped += 1;
        continue;
      }
      const marketplace = toMarketplace(cell("marketplace"));
      const currencyCell = String(cell("currency") ?? "").trim().toUpperCase();
      const currency = /^[A-Z]{3}$/.test(currencyCell) ? currencyCell : MARKETPLACE_CURRENCY[marketplace.toLowerCase()] ?? "USD";
      const row = {
        report_month: month,
        title: title.slice(0, 300),
        asin: String(cell("asin") ?? "").trim() || null,
        format: toFormat(cell("format"), sheetName),
        marketplace,
        net_units: Math.round(toNumber(cell("units"))),
        kenp_read: Math.max(0, Math.round(toNumber(cell("kenp")))),
        currency,
        royalty_amount: Math.round(toNumber(cell("royalty")) * 100) / 100,
      };
      if (!row.net_units && !row.kenp_read && !row.royalty_amount) {
        skipped += 1;
        continue;
      }
      draft.push(row);
    }
  }

  if (!sheets.length) warnings.push("No sheet had a KDP header row (Title + Royalty / Units / KENP).");
  if (skipped && !fileMonth && draft.length === 0) warnings.push("Rows had no report month: pick one and re-import.");

  const seen = new Map<string, number>();
  const rows: ImportRow[] = [];
  for (const row of draft) {
    const key = rowHashKey(row);
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    rows.push({ ...row, row_hash: await sha256Hex(`${key}#${occurrence}`) });
  }
  return { rows, sheets, skipped, warnings };
}

/** A KDP-shaped workbook: one line identical to the seeded Nov 2026 Amazon.com row (to prove dedupe) plus new lines. */
export async function buildSampleExport(): Promise<{ data: ArrayBuffer; fileName: string }> {
  const XLSX = await import("xlsx");
  const header = [
    "Royalty Date",
    "Title",
    "Author Name",
    "ASIN/ISBN",
    "Marketplace",
    "Royalty Type",
    "Transaction Type",
    "Units Sold",
    "Units Refunded",
    "Net Units Sold",
    "Avg. List Price without tax",
    "Royalty",
    "Currency",
  ];
  const paperback = [
    header,
    ["2026-11-30", "Color Your Friends", "The Bearded Bear", "B0DCYF4821", "Amazon.com", "60%", "Standard", 64, 1, 63, 7.99, 204.12, "USD"],
    ["2026-11-30", "Color Your Friends", "The Bearded Bear", "B0DCYF4821", "Amazon.de", "60%", "Standard", 4, 0, 4, 7.49, 10.48, "EUR"],
    ["2026-11-30", "Snowy Owl Says Goodnight", "The Bearded Bear", "B0DSNOWL26", "Amazon.com", "60%", "Standard", 12, 0, 12, 8.99, 38.88, "USD"],
    ["2026-11-30", "Snowy Owl Says Goodnight", "The Bearded Bear", "B0DSNOWL26", "Amazon.com", "40%", "Expanded Distribution", 2, 0, 2, 8.99, 1.92, "USD"],
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(paperback), "Paperback Royalty");
  const data = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return { data, fileName: "KDP_Prior_Month_Royalties-2026-11-sample.xlsx" };
}
