/** Private Supabase Storage bucket for plates, covers, and thumbnails (owner-only RLS on storage.objects). */
export const KDP_BUCKET = "kdp-assets";

const extensionFor = (mimeType: string) => (mimeType === "image/png" ? "png" : "jpg");

export function plateAssetPath(projectId: string, plateNumber: number, mimeType: string, source: "ai" | "upload") {
  return `projects/${projectId}/plates/plate-${String(plateNumber).padStart(3, "0")}-${source}-${Date.now()}.${extensionFor(mimeType)}`;
}

export function coverAssetPath(projectId: string, mimeType: string, source: "ai" | "upload") {
  return `projects/${projectId}/cover/cover-${source}-${Date.now()}.${extensionFor(mimeType)}`;
}

/** 360px JPEG preview stored next to each full-resolution asset for the contact sheet. */
export function thumbPathFor(path: string) {
  return `${path.replace(/\.(png|jpe?g|webp)$/i, "")}.thumb.jpg`;
}
