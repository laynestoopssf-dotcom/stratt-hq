import { NextResponse } from "next/server";
import { GeminiError } from "@/lib/gemini/client";

export class StrattError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function apiError(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export function errorResponse(err: unknown) {
  if (err instanceof GeminiError || err instanceof StrattError) {
    return apiError(err.status, err.code, err.message);
  }
  console.error("[stratt]", err);
  return apiError(500, "internal", err instanceof Error ? err.message : "Unexpected error");
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
