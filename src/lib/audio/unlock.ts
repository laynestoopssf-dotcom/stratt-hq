type AudioContextCtor = typeof AudioContext;

/** iOS 17+ Audio Session API (not yet in lib.dom). */
type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

/**
 * Creates and unlocks the playback context. MUST be called synchronously inside the tap/click handler,
 * before any await: iOS WebKit only lets a context produce sound if it is resumed and fed within the gesture.
 */
export function createUnlockedAudioContext(): AudioContext {
  const Ctor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) throw new Error("Web Audio is not supported in this browser.");

  const context = new Ctor({ latencyHint: "interactive" });
  void context.resume().catch(() => {});

  // A one-frame silent buffer opens the hardware output channel on iOS.
  const silent = context.createBuffer(1, 1, context.sampleRate);
  const source = context.createBufferSource();
  source.buffer = silent;
  source.connect(context.destination);
  source.start(0);
  source.onended = () => source.disconnect();

  return context;
}

/**
 * Switches the iOS audio session to play-and-record for the call (speakerphone/AirPods routing that also
 * plays with the silent switch on). Returns a restore function; a no-op where the API is missing.
 */
export function enterCallAudioSession(): () => void {
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (!session) return () => {};
  const previous = session.type;
  try {
    session.type = "play-and-record";
  } catch {
    return () => {};
  }
  return () => {
    try {
      session.type = previous || "auto";
    } catch {
      // Session already torn down by the OS.
    }
  };
}
