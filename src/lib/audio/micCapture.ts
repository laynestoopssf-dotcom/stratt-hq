const PROCESSOR_NAME = "stratt-pcm-capture";
/** Same-origin static module (public/audio) so it loads identically on localhost, Vercel and iOS WebKit. */
const WORKLET_URL = "/audio/pcm-capture-worklet.js";
export const CAPTURE_RATE = 16000;

const loadedContexts = new WeakSet<BaseAudioContext>();

async function ensureWorklet(context: AudioContext) {
  if (loadedContexts.has(context)) return;
  await context.audioWorklet.addModule(WORKLET_URL);
  loadedContexts.add(context);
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
