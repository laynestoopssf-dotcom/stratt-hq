import { ImageResponse } from "next/og";
import { StrattEmblem } from "@/components/brand/StrattEmblem";

const SIZES = [192, 512] as const;

export function generateImageMetadata() {
  return SIZES.map((px) => ({
    id: String(px),
    size: { width: px, height: px },
    contentType: "image/png",
  }));
}

export default async function Icon({ id }: { id: Promise<string | number> }) {
  const requested = Number(await id);
  const px = SIZES.find((size) => size === requested) ?? 512;
  return new ImageResponse(<StrattEmblem size={px} />, { width: px, height: px });
}
