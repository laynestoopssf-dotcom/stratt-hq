/** PCM <-> base64 helpers for the Gemini Live wire format (16-bit signed little-endian mono). */

export function bytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Decodes base64 16-bit LE PCM into Float32 samples in [-1, 1]. */
export function base64PcmToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const view = new DataView(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) view.setUint8(i, binary.charCodeAt(i));
  const samples = new Float32Array(binary.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 0x8000;
  return samples;
}

/** Reads the rate from a mime type like "audio/pcm;rate=24000". */
export function pcmRate(mimeType: string | undefined, fallback = 24000): number {
  const match = /rate=(\d+)/.exec(mimeType ?? "");
  return match ? Number(match[1]) : fallback;
}

/** RMS level of an analyser's current window, scaled to roughly 0..1 for speech. */
export function analyserLevel(analyser: AnalyserNode, scratch: Float32Array<ArrayBuffer>, gain = 4): number {
  analyser.getFloatTimeDomainData(scratch);
  let sum = 0;
  for (let i = 0; i < scratch.length; i++) sum += scratch[i] * scratch[i];
  return Math.min(1, Math.sqrt(sum / scratch.length) * gain);
}
