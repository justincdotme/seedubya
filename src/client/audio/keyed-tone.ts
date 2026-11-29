import { createVoice, rampTo, type Audio, type Voice } from "./context";

export type KeyedTone = { down(): void; up(): void; dispose(): void };

export function createKeyedTone(audio: Audio, toneHz: () => number): KeyedTone {
  let voice: Voice | null = null;
  let voiceHz = 0;
  return {
    down() {
      if (!audio.running()) return;
      const hz = toneHz();
      if (!voice || voiceHz !== hz) {
        voice?.silence();
        voice = createVoice(audio, "own", hz);
        voiceHz = hz;
      }
      if (voice) rampTo(voice.gain, 1, audio.now());
    },
    up() {
      if (voice && audio.running()) rampTo(voice.gain, 0, audio.now());
    },
    dispose() {
      voice?.silence();
      voice = null;
    },
  };
}
