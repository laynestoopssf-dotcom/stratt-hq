"use client";

import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { KDP_BUCKET, thumbPathFor } from "@/lib/kdp/storage";

const SIGNED_URL_TTL_S = 60 * 60;
export const ACCEPTED_ART = ["image/png", "image/jpeg"];

const storage = () => getSupabaseBrowserClient().storage.from(KDP_BUCKET);

/** Signed preview URLs (thumbnail when one exists, else the full asset) for private kdp-assets paths. */
export function useSignedThumbs(paths: string[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = [...new Set(paths)].sort().join("\n");

  useEffect(() => {
    const wanted = key ? key.split("\n") : [];
    const missing = wanted.filter((path) => !(path in urls));
    if (!missing.length) return;
    let cancelled = false;

    (async () => {
      const found: Record<string, string> = {};
      const { data: thumbs } = await storage().createSignedUrls(missing.map(thumbPathFor), SIGNED_URL_TTL_S);
      const noThumb: string[] = [];
      missing.forEach((path, index) => {
        const entry = thumbs?.[index];
        if (entry?.signedUrl && !entry.error) found[path] = entry.signedUrl;
        else noThumb.push(path);
      });
      if (noThumb.length) {
        const { data: fulls } = await storage().createSignedUrls(noThumb, SIGNED_URL_TTL_S);
        noThumb.forEach((path, index) => {
          const entry = fulls?.[index];
          if (entry?.signedUrl) found[path] = entry.signedUrl;
        });
      }
      if (!cancelled) setUrls((current) => ({ ...current, ...found }));
    })();

    return () => {
      cancelled = true;
    };
    // `urls` is a cache: re-running when it changes would only find nothing missing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return urls;
}

export async function signFullUrl(path: string) {
  const { data } = await storage().createSignedUrl(path, SIGNED_URL_TTL_S);
  return data?.signedUrl ?? null;
}

export async function downloadArt(path: string): Promise<Uint8Array | null> {
  const { data, error } = await storage().download(path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

async function makeThumb(file: Blob): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 360 / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
  } catch {
    return null;
  }
}

/** Uploads full-resolution art plus a 360px preview; the owner-only storage RLS policies authorize both. */
export async function uploadArt(file: File, path: string) {
  const { error } = await storage().upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(error.message);
  const thumb = await makeThumb(file);
  if (thumb) await storage().upload(thumbPathFor(path), thumb, { contentType: "image/jpeg", upsert: true });
}

export async function removeArt(path: string | null) {
  if (path) await storage().remove([path, thumbPathFor(path)]);
}

export function saveBlob(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "kdp-book";
}
