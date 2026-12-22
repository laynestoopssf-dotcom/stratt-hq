const PROCESSOR_NAME = "stratt-pcm-capture";
export const CAPTURE_RATE = 16000;

/**
 * AudioWorklet that downmixes to mono, box-filter downsamples from the context rate to 16 kHz, converts to
 * 16-bit signed PCM, and posts 40 ms chunks (640 samples) to the main thread as transferable buffers.
 */
const WORKLET_SOURCE = `
class StrattPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / ${CAPTURE_RATE};
    this.chunk = 640;
    this.out = new Int16Array(this.chunk);
    this.index = 0;
    this.sum = 0;
    this.count = 0;
    this.phase = 0;
  }
  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const frames = channels[0].length;
    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (let c = 0; c < channels.length; c++) sample += channels[c][i];
      this.sum += sample / channels.length;
      this.count++;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        const value = Math.max(-1, Math.min(1, this.sum / this.count));
        this.sum = 0;
        this.count = 0;
        this.out[this.index++] = value < 0 ? value * 0x8000 : value * 0x7fff;
        if (this.index === this.chunk) {
          this.port.postMessage(this.out.buffer, [this.out.buffer]);
          this.out = new Int16Array(this.chunk);
          this.index = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("${PROCESSOR_NAME}", StrattPcmCapture);
`;

const loadedContexts = new WeakSet<BaseAudioContext>();

async function ensureWorklet(context: AudioContext) {
  if (loadedContexts.has(context)) return;
  const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "application/javascript" }));
  try {
    await context.audioWorklet.addModule(url);
    loadedContexts.add(context);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Microphone -> analyser (for the orb) -> PCM worklet. Chunks are delivered via `onChunk`. */
export class MicCapture {
  private constructor(
    readonly analyser: AnalyserNode,
    private readonly stream: MediaStream,
    private readonly nodes: AudioNode[],
    private readonly worklet: AudioWorkletNode,
  ) {}

  static async start(context: AudioContext, onChunk: (pcm16: ArrayBuffer) => void): Promise<MicCapture> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    try {
      await ensureWorklet(context);
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.6;
      const worklet = new AudioWorkletNode(context, PROCESSOR_NAME, { numberOfInputs: 1, numberOfOutputs: 1 });
      // A silent sink keeps the worklet in the rendered graph without routing the mic to the speakers.
      const sink = context.createGain();
      sink.gain.value = 0;

      source.connect(analyser);
      source.connect(worklet);
      worklet.connect(sink);
      sink.connect(context.destination);
      worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onChunk(event.data);

      return new MicCapture(analyser, stream, [source, analyser, sink], worklet);
    } catch (err) {
      stream.getTracks().forEach((track) => track.stop());
      throw err;
    }
  }

  stop() {
    this.worklet.port.onmessage = null;
    this.worklet.disconnect();
    this.nodes.forEach((node) => node.disconnect());
    this.stream.getTracks().forEach((track) => track.stop());
  }
}
