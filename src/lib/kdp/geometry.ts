/** KDP paperback print geometry (inches unless noted). Pure functions shared by the studio UI, PDF compiler, and tests. */

export const PT_PER_IN = 72;
export const BLEED_IN = 0.125;
export const SAFE_MARGIN_IN = 0.375;
/** KDP only allows spine text from 80 pages up. */
export const SPINE_TEXT_MIN_PAGES = 80;
/** Clearance KDP requires on each side of spine text. */
export const SPINE_TEXT_MARGIN_IN = 0.0625;
export const BARCODE_BOX = { width: 2.0, height: 1.2, inset: 0.25 } as const;
/** Title page + blank before the plates, QR bonus page + blank after. */
export const FRONT_MATTER_PAGES = 2;
export const BACK_MATTER_PAGES = 2;

export const PAPER_TYPES = ["white", "cream", "standard_color", "premium_color"] as const;
export type PaperType = (typeof PAPER_TYPES)[number];

export const SPINE_PER_PAGE_IN: Record<PaperType, number> = {
  white: 0.002252,
  standard_color: 0.002252,
  cream: 0.0025,
  premium_color: 0.002347,
};

export const PAPER_LABELS: Record<PaperType, string> = {
  white: "Black & white interior, white paper",
  cream: "Black & white interior, cream paper",
  standard_color: "Standard color interior, white paper",
  premium_color: "Premium color interior, white paper",
};

export type BookSpec = {
  trimWidthIn: number;
  trimHeightIn: number;
  pageCount: number;
  paperType: PaperType;
  includeBleed: boolean;
};

export const toPt = (inches: number) => inches * PT_PER_IN;
const round = (value: number, places = 6) => Math.round(value * 10 ** places) / 10 ** places;

export function spineWidthIn(pageCount: number, paperType: PaperType): number {
  return round(pageCount * SPINE_PER_PAGE_IN[paperType]);
}

/** Interior page size: trim, or trim + 0.125" width and + 0.25" height with bleed (8.625 x 11.25 for 8.5 x 11). */
export function interiorPageIn({ trimWidthIn, trimHeightIn, includeBleed }: BookSpec) {
  return includeBleed
    ? { width: round(trimWidthIn + BLEED_IN), height: round(trimHeightIn + 2 * BLEED_IN) }
    : { width: trimWidthIn, height: trimHeightIn };
}

/** Single-sided coloring layout: each plate is backed by a blank page. 96 pages hold 46 plates. */
export function plateSlots(pageCount: number): number {
  return Math.max(0, Math.floor((pageCount - FRONT_MATTER_PAGES - BACK_MATTER_PAGES) / 2));
}

/** Plates that fill the interior: approved art first (by plate number), then unapproved fillers for draft previews. */
export function choosePlates<T extends { plate_number: number; status: string }>(
  plates: T[],
  slots: number,
  hasArt: (plate: T) => boolean,
): T[] {
  const ordered = [...plates].sort((a, b) => a.plate_number - b.plate_number);
  const chosen = ordered.filter((plate) => plate.status === "approved" && hasArt(plate)).slice(0, slots);
  for (const plate of ordered) {
    if (chosen.length >= slots) break;
    if (!chosen.includes(plate)) chosen.push(plate);
  }
  return chosen.sort((a, b) => a.plate_number - b.plate_number);
}

/** Full wrap cover: back + spine + front with 0.125" bleed on all four outer edges. */
export function coverLayoutIn(spec: BookSpec) {
  const spine = spineWidthIn(spec.pageCount, spec.paperType);
  const width = round(spec.trimWidthIn * 2 + spine + 2 * BLEED_IN);
  const height = round(spec.trimHeightIn + 2 * BLEED_IN);
  const spineX = round(BLEED_IN + spec.trimWidthIn);
  return {
    width,
    height,
    spine,
    spineText: spec.pageCount >= SPINE_TEXT_MIN_PAGES,
    back: { x: 0, width: spineX },
    spineBox: { x: spineX, width: spine },
    front: { x: round(spineX + spine), width: round(spec.trimWidthIn + BLEED_IN) },
    /** Lower-right of the back cover, 0.25" from the bottom trim line and from the spine fold. */
    barcode: {
      x: round(spineX - BARCODE_BOX.inset - BARCODE_BOX.width),
      y: round(BLEED_IN + BARCODE_BOX.inset),
      width: BARCODE_BOX.width,
      height: BARCODE_BOX.height,
    },
  };
}

export function formatInches(value: number, places = 3) {
  return `${value.toFixed(places)}"`;
}
