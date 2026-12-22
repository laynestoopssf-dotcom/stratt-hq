// STRATT HQ Boardroom Call capture worklet.
// Downmixes the mic to mono, box-filter downsamples from the AudioContext rate to 16 kHz, converts to
// 16-bit signed PCM, and posts 40 ms chunks (640 samples) to the main thread as transferable buffers.
// Served same-origin from /public so it loads identically on localhost, Vercel HTTPS and iOS WebKit.

const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 640;

class StrattPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.out = new Int16Array(CHUNK_SAMPLES);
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
        if (this.index === CHUNK_SAMPLES) {
          this.port.postMessage(this.out.buffer, [this.out.buffer]);
          this.out = new Int16Array(CHUNK_SAMPLES);
          this.index = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("stratt-pcm-capture", StrattPcmCapture);
