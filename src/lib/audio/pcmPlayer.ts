import { base64PcmToFloat32, pcmRate } from "./pcm";

/** Small lead so the first chunk of a turn is not scheduled in the past. */
const START_LEAD_SECONDS = 0.04;

/**
 * Gapless streaming PCM player: each chunk becomes an AudioBufferSourceNode scheduled at a running cursor,
 * routed through an output analyser (drives the orb lip-sync) to the speakers. `interrupt()` is barge-in.
 */
export class PcmPlayer {
  readonly analyser: AnalyserNode;
  private cursor = 0;
  private readonly sources = new Set<AudioBufferSourceNode>();

  constructor(private readonly context: AudioContext) {
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.5;
    this.analyser.connect(context.destination);
  }

  get playing() {
    return this.sources.size > 0;
  }

  enqueue(base64: string, mimeType?: string) {
    const samples = base64PcmToFloat32(base64);
    if (samples.length === 0) return;
    const buffer = this.context.createBuffer(1, samples.length, pcmRate(mimeType));
    buffer.copyToChannel(samples, 0);

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    const startAt = Math.max(this.cursor, this.context.currentTime + START_LEAD_SECONDS);
    source.start(startAt);
    this.cursor = startAt + buffer.duration;

    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      source.disconnect();
    };
  }

  /** Stops everything playing or queued immediately and resets the cursor. */
  interrupt() {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
      source.disconnect();
    }
    this.sources.clear();
    this.cursor = 0;
  }

  dispose() {
    this.interrupt();
    this.analyser.disconnect();
  }
}
