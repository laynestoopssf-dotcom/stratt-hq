/** Dimensionality of every stored embedding (matches extensions.vector(768) in migration 009). */
export const EMBEDDING_DIMENSIONS = 768;

/** Truncated Matryoshka outputs (anything below 3072 dims) are not unit-length, so cosine search needs this. */
export function l2Normalize(values: readonly number[]): number[] | null {
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm === 0) return null;
  return values.map((value) => value / norm);
}

/** pgvector text literal accepted by PostgREST for vector columns and RPC args. */
export function toPgVector(values: readonly number[]): string {
  return `[${values.map((value) => Number(value.toFixed(7))).join(",")}]`;
}
