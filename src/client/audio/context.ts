import type { ToneSpan } from "../../shared/timing";
import { RAMP } from "./schedule";

export type AudioBus = "own" | "incoming" | "direct";
export type Audio = {
  now(): number;
  running(): boolean;
  unlock(): Promise<boolean>;
  setMute(bus: "own" | "incoming", muted: boolean): void;
  output(bus: AudioBus): AudioNode | null;
  onStateChange(listener: () => void): () => void;
};
export type Voice = { gain: AudioParam; stop(at: number): void; silence(): void };

const MASTER_LEVEL = 0.28;

export function rampTo(param: AudioParam, value: number, at: number): void {
  param.cancelScheduledValues(at);
  param.setValueAtTime(param.value, at);
  param.linearRampToValueAtTime(value, at + RAMP);
}

export function playTone(param: AudioParam, tone: ToneSpan): void {
  param.setValueAtTime(0, tone.on);
  param.linearRampToValueAtTime(1, tone.on + RAMP);
  param.setValueAtTime(1, tone.off);
  param.linearRampToValueAtTime(0, tone.off + RAMP);
}

export function createVoice(audio: Audio, bus: AudioBus, hz: number): Voice | null {
  const out = audio.output(bus);
  if (!out) return null;
  const context = out.context;
  const oscillator = context.createOscillator();
  oscillator.type = "sine";
  oscillator.frequency.value = hz;
  const level = context.createGain();
  level.gain.value = 0;
  oscillator.connect(level);
  level.connect(out);
  oscillator.onended = () => level.disconnect();
  oscillator.start();
  return {
    gain: level.gain,
    stop: (at) => oscillator.stop(at),
    silence() {
      // Uses the voice's own clock, which stays right even while Audio.now() is on the fallback clock.
      rampTo(level.gain, 0, context.currentTime);
      oscillator.stop(context.currentTime + RAMP);
    },
  };
}

export function createAudio(): Audio {
  let context: AudioContext | null = null;
  let buses: Record<AudioBus, GainNode> | null = null;
  const muted = { own: false, incoming: false };
  const listeners = new Set<() => void>();

  const running = (): boolean => context !== null && context.state === "running";

  function build(): AudioContext {
    const created = new AudioContext();
    const master = created.createGain();
    master.gain.value = MASTER_LEVEL;
    master.connect(created.destination);
    const stage = (silent: boolean): GainNode => {
      const node = created.createGain();
      node.gain.value = silent ? 0 : 1;
      node.connect(master);
      return node;
    };
    buses = { own: stage(muted.own), incoming: stage(muted.incoming), direct: stage(false) };
    created.onstatechange = () => {
      for (const listener of listeners) listener();
    };
    return created;
  }

  return {
    now: () => (context !== null && running() ? context.currentTime : performance.now() / 1000),
    running,
    async unlock() {
      try {
        context ??= build();
        if (context.state !== "running") await context.resume();
      } catch {
        // A refused resume leaves the sound-off banner up, and the next gesture tries again.
      }
      return running();
    },
    setMute(bus, value) {
      muted[bus] = value;
      if (context && buses) rampTo(buses[bus].gain, value ? 0 : 1, context.currentTime);
    },
    output: (bus) => (running() && buses ? buses[bus] : null),
    onStateChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
