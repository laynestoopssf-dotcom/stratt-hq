import { choosePlates, plateSlots, type BookSpec, type PaperType } from "@/lib/kdp/geometry";
import type { Tables } from "@/types/database";

export type KdpProject = Tables<"kdp_book_projects">;
export type KdpPlate = Tables<"kdp_book_plates">;
export type SheetTarget = "cover" | number;

export type SheetItem = {
  target: SheetTarget;
  label: string;
  caption: string;
  prompt: string;
  status: string;
  path: string | null;
  note: string | null;
  /** Approved-or-not plate that will not fit in the interior's plate slots. */
  spare: boolean;
};

export const PLATE_STATUS_COLORS: Record<string, string> = {
  queued: "#56627a",
  generating: "#06b6d4",
  awaiting_layne: "#f59e0b",
  approved: "#10b981",
  rejected: "#ef4444",
};

export const PROJECT_STATUS_COLORS: Record<string, string> = {
  draft: "#56627a",
  artwork_review: "#f59e0b",
  print_ready: "#10b981",
  uploaded_to_kdp: "#6366f1",
};

export function specOf(project: KdpProject): BookSpec {
  return {
    trimWidthIn: Number(project.trim_width_in),
    trimHeightIn: Number(project.trim_height_in),
    pageCount: project.interior_page_count,
    paperType: project.paper_type as PaperType,
    includeBleed: project.include_bleed,
  };
}

export function coverStatus(project: KdpProject) {
  if (project.cover_approved) return "approved";
  return project.cover_storage_path ? "awaiting_layne" : "queued";
}

export function readiness(project: KdpProject, plates: KdpPlate[]) {
  const slots = plateSlots(project.interior_page_count);
  const approved = plates.filter((plate) => plate.status === "approved" && plate.storage_path).length;
  const inSlots = Math.min(approved, slots);
  return {
    slots,
    approved,
    awaiting: plates.filter((plate) => plate.status === "awaiting_layne").length,
    printReady: project.cover_approved && Boolean(project.cover_storage_path) && inSlots >= slots,
  };
}

export function sheetItems(project: KdpProject, plates: KdpPlate[]): SheetItem[] {
  const slots = plateSlots(project.interior_page_count);
  const inBook = new Set(choosePlates(plates, slots, (plate) => Boolean(plate.storage_path)).map((plate) => plate.id));
  const cover: SheetItem = {
    target: "cover",
    label: "Cover",
    caption: "Front cover art",
    prompt: project.cover_prompt ?? "",
    status: coverStatus(project),
    path: project.cover_storage_path,
    note: null,
    spare: false,
  };
  return [
    cover,
    ...[...plates]
      .sort((a, b) => a.plate_number - b.plate_number)
      .map((plate) => ({
        target: plate.plate_number,
        label: `Plate ${plate.plate_number}`,
        caption: plate.caption ?? "",
        prompt: plate.prompt,
        status: plate.status,
        path: plate.storage_path,
        note: plate.revision_note,
        spare: !inBook.has(plate.id),
      })),
  ];
}
