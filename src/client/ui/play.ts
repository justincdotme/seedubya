import type { Words } from "../../shared/morse";
import type { Audio } from "../audio/context";
import { playWords, type Playback } from "../audio/player";
import type { Settings } from "../settings";

export type PlayUi = { onGlyph(flat: number | null): void; onStop(): void };

type Current = { playback: Playback | null; ui: PlayUi };
let current: Current | null = null;

export function stopPlayback(): void {
  const stopping = current;
  current = null;
  if (!stopping) return;
  stopping.playback?.stop();
  stopping.ui.onGlyph(null);
  stopping.ui.onStop();
}

export function play(audio: Audio, words: Words, settings: Settings, ui: PlayUi): void {
  stopPlayback();
  const entry: Current = { playback: null, ui };
  current = entry;
  entry.playback = playWords(audio, words, {
    speeds: { charWpm: settings.charWpm, overallWpm: settings.overallWpm },
    toneHz: settings.toneHz,
    onGlyph: (flat) => {
      if (current === entry) ui.onGlyph(flat);
    },
    onEnd: () => {
      if (current !== entry) return;
      current = null;
      ui.onGlyph(null);
      ui.onStop();
    },
  });
}
