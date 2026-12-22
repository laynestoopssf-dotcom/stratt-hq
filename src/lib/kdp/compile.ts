import {
  PDFDocument,
  StandardFonts,
  clip,
  degrees,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import { create as createQr } from "qrcode";
import {
  BACK_MATTER_PAGES,
  FRONT_MATTER_PAGES,
  SAFE_MARGIN_IN,
  SPINE_TEXT_MARGIN_IN,
  BLEED_IN,
  choosePlates,
  coverLayoutIn,
  interiorPageIn,
  plateSlots,
  toPt,
  type BookSpec,
} from "./geometry";

/** Browser-side (or Node) print compiler for KDP interiors and full wrap covers. No DOM APIs. */

export type CompileProject = {
  title: string;
  subtitle: string | null;
  authorImprint: string;
  qrBonusUrl: string;
  qrBonusHeadline: string | null;
  /** Plain-text back-cover blurb. */
  blurb: string;
  spec: BookSpec;
};

export type PlateArt = {
  plate_number: number;
  status: string;
  caption: string | null;
  bytes: Uint8Array | null;
};

export type InteriorReport = {
  pages: number;
  slots: number;
  approvedInSlots: number;
  placeholders: number;
  printReady: boolean;
};

const INK = rgb(0.07, 0.07, 0.09);
const MUTED = rgb(0.42, 0.44, 0.5);
const INDIGO = rgb(0.388, 0.4, 0.945);
const CRIMSON = rgb(0.86, 0.15, 0.15);
const WHITE = rgb(1, 1, 1);
const BACK_TINT = rgb(0.937, 0.941, 1);

/** Standard PDF fonts are WinAnsi-only; drop anything they cannot encode (emoji, CJK). */
function safe(text: string) {
  return text.replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, "");
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of safe(paragraph).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** Largest font size (down to `min`) at which `text` fits on one line. */
function fitSize(font: PDFFont, text: string, max: number, min: number, width: number) {
  let size = max;
  while (size > min && font.widthOfTextAtSize(safe(text), size) > width) size -= 0.5;
  return size;
}

function drawCentered(page: PDFPage, text: string, font: PDFFont, size: number, centerX: number, y: number, color = INK) {
  const clean = safe(text);
  page.drawText(clean, { x: centerX - font.widthOfTextAtSize(clean, size) / 2, y, size, font, color });
}

async function embedImage(doc: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await doc.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
  } catch {
    return null;
  }
  return null;
}

/** Draws `image` scaled to fit (contain) or fill (cover, clipped) the box. */
function drawImageInBox(page: PDFPage, image: PDFImage, box: { x: number; y: number; width: number; height: number }, mode: "contain" | "cover") {
  const scale =
    mode === "contain"
      ? Math.min(box.width / image.width, box.height / image.height)
      : Math.max(box.width / image.width, box.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const x = box.x + (box.width - width) / 2;
  const y = box.y + (box.height - height) / 2;
  if (mode === "cover") {
    page.pushOperators(pushGraphicsState(), rectangle(box.x, box.y, box.width, box.height), clip(), endPath());
    page.drawImage(image, { x, y, width, height });
    page.pushOperators(popGraphicsState());
  } else {
    page.drawImage(image, { x, y, width, height });
  }
}

/** Vector QR code (dark modules as filled rectangles, merged per row) so it stays crisp at any print size. */
function drawQr(page: PDFPage, url: string, x: number, y: number, size: number) {
  const { modules } = createQr(url, { errorCorrectionLevel: "M" });
  const quiet = 4;
  const cell = size / (modules.size + quiet * 2);
  page.drawRectangle({ x, y, width: size, height: size, color: WHITE });
  for (let row = 0; row < modules.size; row++) {
    let runStart = -1;
    for (let col = 0; col <= modules.size; col++) {
      const dark = col < modules.size && modules.get(row, col);
      if (dark && runStart < 0) runStart = col;
      if (!dark && runStart >= 0) {
        page.drawRectangle({
          x: x + (quiet + runStart) * cell,
          y: y + size - (quiet + row + 1) * cell,
          width: (col - runStart) * cell + 0.01,
          height: cell + 0.01,
          color: INK,
        });
        runStart = -1;
      }
    }
  }
}

/**
 * KDP interior: title page, blank, then each plate on a right-hand page backed by a blank (marker bleed-through),
 * then the QR bonus page and a final blank. Unapproved slots render as labelled DRAFT placeholders.
 */
export async function compileInterior(project: CompileProject, plates: PlateArt[]): Promise<{ bytes: Uint8Array; report: InteriorReport }> {
  const { spec } = project;
  const doc = await PDFDocument.create();
  doc.setTitle(`${project.title} - KDP interior`);
  doc.setAuthor(project.authorImprint);
  doc.setCreator("STRATT HQ KDP Book Studio");

  const pageIn = interiorPageIn(spec);
  const pageW = toPt(pageIn.width);
  const pageH = toPt(pageIn.height);
  const margin = toPt(SAFE_MARGIN_IN + (spec.includeBleed ? BLEED_IN : 0));
  const safeBox = { x: margin, y: margin, width: pageW - 2 * margin, height: pageH - 2 * margin };
  const [regular, bold] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);
  const blank = () => doc.addPage([pageW, pageH]);

  // Page 1: This Book Belongs To
  const title = doc.addPage([pageW, pageH]);
  drawCentered(title, "This Book Belongs To:", bold, 34, pageW / 2, pageH * 0.62);
  title.drawLine({ start: { x: pageW * 0.18, y: pageH * 0.5 }, end: { x: pageW * 0.82, y: pageH * 0.5 }, thickness: 2, color: INK });
  const titleSize = fitSize(bold, project.title, 20, 10, safeBox.width);
  drawCentered(title, project.title, bold, titleSize, pageW / 2, margin + 54, MUTED);
  drawCentered(title, project.authorImprint, regular, 11, pageW / 2, margin + 34, MUTED);
  blank();

  const slots = plateSlots(spec.pageCount);
  const chosen = choosePlates(plates, slots, (plate) => plate.bytes !== null);
  let approvedInSlots = 0;
  let placeholders = 0;

  for (let slot = 0; slot < slots; slot++) {
    const plate = chosen[slot];
    const page = doc.addPage([pageW, pageH]);
    const image = plate?.bytes ? await embedImage(doc, plate.bytes) : null;
    const approved = plate?.status === "approved" && image !== null;
    if (approved) approvedInSlots += 1;
    else placeholders += 1;

    if (image) drawImageInBox(page, image, safeBox, "contain");
    if (!approved) {
      const label = plate
        ? `DRAFT PLACEHOLDER - Plate ${plate.plate_number} (${plate.status.replace(/_/g, " ")})`
        : `DRAFT PLACEHOLDER - empty slot ${slot + 1}`;
      if (!image) {
        page.drawRectangle({ ...safeBox, borderColor: CRIMSON, borderWidth: 2, borderDashArray: [8, 6] });
        if (plate?.caption) drawCentered(page, plate.caption.slice(0, 80), regular, 12, pageW / 2, pageH / 2 - 24, MUTED);
      }
      page.drawRectangle({ x: safeBox.x, y: pageH / 2 - 14, width: safeBox.width, height: 30, color: WHITE, opacity: 0.85 });
      drawCentered(page, label, bold, fitSize(bold, label, 14, 8, safeBox.width - 16), pageW / 2, pageH / 2 - 4, CRIMSON);
    }
    blank();
  }

  const fillers = spec.pageCount - FRONT_MATTER_PAGES - BACK_MATTER_PAGES - slots * 2;
  for (let i = 0; i < fillers; i++) blank();

  // QR bonus page
  const qrPage = doc.addPage([pageW, pageH]);
  const headline = project.qrBonusHeadline?.trim() || "Free Bonus Coloring Pack!";
  drawCentered(qrPage, headline, bold, fitSize(bold, headline, 30, 14, safeBox.width), pageW / 2, pageH - margin - 72);
  drawCentered(qrPage, "More free printable coloring pages for your family.", regular, 14, pageW / 2, pageH - margin - 100, MUTED);
  const qrSize = toPt(3);
  drawQr(qrPage, project.qrBonusUrl, (pageW - qrSize) / 2, pageH / 2 - qrSize / 2 - 10, qrSize);
  drawCentered(qrPage, "Grown-ups: scan with your phone camera to get the pack.", regular, 12, pageW / 2, pageH / 2 - qrSize / 2 - 40, MUTED);
  drawCentered(qrPage, project.qrBonusUrl.replace(/^https:\/\//, ""), bold, 12, pageW / 2, pageH / 2 - qrSize / 2 - 60, INDIGO);
  blank();

  const bytes = await doc.save();
  return {
    bytes,
    report: { pages: doc.getPageCount(), slots, approvedInSlots, placeholders, printReady: approvedInSlots === slots },
  };
}

/** Full wrap cover: back (blurb + barcode reserve), spine (text only from 80 pages), front (art + title band). */
export async function compileCover(
  project: CompileProject,
  art: { bytes: Uint8Array | null; approved: boolean },
): Promise<{ bytes: Uint8Array; layout: ReturnType<typeof coverLayoutIn> }> {
  const layout = coverLayoutIn(project.spec);
  const doc = await PDFDocument.create();
  doc.setTitle(`${project.title} - KDP cover`);
  doc.setAuthor(project.authorImprint);
  doc.setCreator("STRATT HQ KDP Book Studio");
  const [regular, bold] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);

  const W = toPt(layout.width);
  const H = toPt(layout.height);
  const page = doc.addPage([W, H]);
  const bleed = toPt(BLEED_IN);
  const margin = toPt(SAFE_MARGIN_IN);

  // Back cover
  const backW = toPt(layout.back.width);
  page.drawRectangle({ x: 0, y: 0, width: backW, height: H, color: BACK_TINT });
  const backTextX = bleed + margin;
  const backTextW = backW - bleed - 2 * margin;
  let cursor = H - bleed - margin - 26;
  for (const line of wrap(bold, project.title, 22, backTextW).slice(0, 2)) {
    page.drawText(line, { x: backTextX, y: cursor, size: 22, font: bold, color: INDIGO });
    cursor -= 28;
  }
  cursor -= 8;
  for (const line of wrap(regular, project.blurb, 12, backTextW).slice(0, 22)) {
    page.drawText(line, { x: backTextX, y: cursor, size: 12, font: regular, color: INK });
    cursor -= 17;
  }
  const qrSize = toPt(1.1);
  drawQr(page, project.qrBonusUrl, backTextX, toPt(layout.barcode.y), qrSize);
  page.drawText("Free bonus coloring pack inside!", { x: backTextX + qrSize + 10, y: toPt(layout.barcode.y) + qrSize / 2, size: 11, font: bold, color: INDIGO });
  page.drawText(safe(project.authorImprint), { x: backTextX + qrSize + 10, y: toPt(layout.barcode.y) + qrSize / 2 - 16, size: 10, font: regular, color: MUTED });
  // KDP prints the ISBN barcode here; keep it clean white.
  page.drawRectangle({
    x: toPt(layout.barcode.x),
    y: toPt(layout.barcode.y),
    width: toPt(layout.barcode.width),
    height: toPt(layout.barcode.height),
    color: WHITE,
  });

  // Spine
  const spineX = toPt(layout.spineBox.x);
  const spineW = toPt(layout.spineBox.width);
  page.drawRectangle({ x: spineX, y: 0, width: spineW, height: H, color: INDIGO });
  if (layout.spineText) {
    const usable = spineW - 2 * toPt(SPINE_TEXT_MARGIN_IN);
    const size = Math.max(5, Math.min(10, usable * 0.8));
    const text = safe(`${project.title}  |  ${project.authorImprint}`);
    const textW = bold.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: spineX + spineW / 2 - size * 0.35,
      y: H / 2 + textW / 2,
      size,
      font: bold,
      color: WHITE,
      rotate: degrees(-90),
    });
  }

  // Front cover
  const frontX = toPt(layout.front.x);
  const frontW = toPt(layout.front.width);
  const frontBox = { x: frontX, y: 0, width: frontW, height: H };
  const image = art.bytes ? await embedImage(doc, art.bytes) : null;
  if (image) drawImageInBox(page, image, frontBox, "cover");
  else page.drawRectangle({ ...frontBox, color: BACK_TINT });

  const trimW = frontW - bleed;
  const centerX = frontX + trimW / 2;
  const bandH = toPt(2.1);
  page.drawRectangle({ x: frontX, y: H - bleed - margin - bandH, width: frontW, height: bandH + margin + bleed, color: WHITE, opacity: 0.88 });
  const titleSize = fitSize(bold, project.title, 46, 18, trimW - 2 * margin);
  drawCentered(page, project.title, bold, titleSize, centerX, H - bleed - margin - titleSize - 4, INDIGO);
  if (project.subtitle) {
    const subtitleLines = wrap(regular, project.subtitle, 15, trimW - 2 * margin).slice(0, 2);
    subtitleLines.forEach((line, index) =>
      drawCentered(page, line, regular, 15, centerX, H - bleed - margin - titleSize - 30 - index * 19, INK),
    );
  }
  page.drawRectangle({ x: frontX, y: 0, width: frontW, height: bleed + margin + 26, color: WHITE, opacity: 0.88 });
  drawCentered(page, project.authorImprint, bold, 14, centerX, bleed + margin, INK);

  if (!art.approved) {
    page.drawRectangle({ x: frontX + margin, y: H / 2 - 16, width: trimW - 2 * margin, height: 32, color: WHITE, opacity: 0.9 });
    drawCentered(page, "DRAFT - cover art not approved", bold, 16, centerX, H / 2 - 6, CRIMSON);
  }

  return { bytes: await doc.save(), layout };
}
