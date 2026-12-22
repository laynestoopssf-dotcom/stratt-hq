import { z } from "zod";

/** Upload-packet fields stored in kdp_book_projects.kdp_metadata. */
export const kdpMetadataSchema = z.object({
  keywords: z.array(z.string()).default([]),
  description_html: z.string().default(""),
  bisac: z.array(z.string()).default([]),
  age_and_trim: z.string().default(""),
  theme: z.string().default(""),
  cover_brief: z.string().default(""),
  ai_checklist: z.array(z.string()).default([]),
  ai_images: z.boolean().default(true),
  ai_text: z.boolean().default(true),
  image_model: z.string().optional(),
});
export type KdpMetadata = z.infer<typeof kdpMetadataSchema>;

export function readMetadata(value: unknown): KdpMetadata {
  const parsed = kdpMetadataSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : kdpMetadataSchema.parse({});
}

export const IMPRINTS = ["The Bearded Bear", "Little Blueberry Publishing"] as const;
export const KEYWORD_SLOTS = 7;
export const KEYWORD_MAX_CHARS = 50;

/** "Title: Subtitle" (or "Title - Subtitle") as written by the kdp_book_production_pack playbook. */
export function splitTitle(value: string): { title: string; subtitle: string | null } {
  const match = /^(.+?)\s*(?::| [-–—] )\s*(.+)$/.exec(value.trim());
  return match ? { title: match[1].trim(), subtitle: match[2].trim() } : { title: value.trim(), subtitle: null };
}

export type PlateSeed = { caption: string; prompt: string };

/** Splits the playbook's illustration batch into the THEME line and "PLATE NN | subject | composition" seeds. */
export function parseIllustrationBatch(batch: string[]): { theme: string; plates: PlateSeed[] } {
  let theme = "";
  const plates: PlateSeed[] = [];
  for (const line of batch) {
    const parts = line.split("|").map((part) => part.trim()).filter(Boolean);
    const head = parts[0]?.toUpperCase() ?? "";
    if (head.startsWith("THEME")) {
      theme = [parts[0].replace(/^THEME\s*:?\s*/i, ""), ...parts.slice(1)].filter(Boolean).join(". ");
    } else if (head.startsWith("PLATE") && parts.length >= 2) {
      plates.push({ caption: parts[1], prompt: parts.slice(1).join(". ") });
    } else if (line.trim()) {
      plates.push({ caption: line.trim().slice(0, 80), prompt: line.trim() });
    }
  }
  return { theme, plates };
}

export function stripHtml(html: string) {
  return html
    .replace(/<li[^>]*>/gi, "\u2022 ")
    .replace(/<\/(p|li|h[1-6]|ul|ol)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
