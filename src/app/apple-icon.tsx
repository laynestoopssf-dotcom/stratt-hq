import { ImageResponse } from "next/og";
import { StrattEmblem } from "@/components/brand/StrattEmblem";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<StrattEmblem size={size.width} />, size);
}
