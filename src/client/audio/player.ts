import type { Words } from "../../shared/morse";
import { buildTimeline, type Speeds } from "../../shared/timing";
import { createVoice, playTone, type Audio, type Voice } from "./context";
import { LEAD, RAMP, shiftTimeline } from "./schedule";

export type Playback = { stop(): void };

let active: Playback | null = null;

export function playWords(
  audio: Audio,
  words: Words,
  opts: { speeds: Speeds; toneHz: number; onGlyph(flat: number | null): void; onEnd(): void },
): Playback {
  active?.stop();
  const timeline = buildTimeline(words, opts.speeds);
  let startAt = audio.now() + LEAD;
  let elapsed = 0;
  let clockRunning = audio.running();
  let voice = scheduleFrom(0);
  let shown: number | null = null;
  let done = false;
  let frame = requestAnimationFrame(tick);
  const unsubscribe = audio.onStateChange(retime);
  const playback: Playback = { stop: finish };
  active = playback;
  return playback;

  function scheduleFrom(offset: number): Voice | null {
    const created = createVoice(audio, "direct", opts.toneHz);
    if (!created) return null;
    for (const tone of shiftTimeline(timeline, startAt).elements) {
      if (tone.off > startAt + offset) playTone(created.gain, tone);
    }
    created.stop(startAt + timeline.duration + RAMP);
    return created;
  }

  function retime(): void {
    if (done || audio.running() === clockRunning) return;
    clockRunning = audio.running();
    voice?.silence();
    // The highlight keeps its place and the rest of the sound moves onto the clock that took over.
    startAt = audio.now() - elapsed;
    voice = scheduleFrom(elapsed);
  }

  function tick(): void {
    elapsed = audio.now() - startAt;
    const span = timeline.glyphs.find((glyph) => elapsed >= glyph.start && elapsed < glyph.end);
    const flat = span ? span.flat : null;
    if (flat !== shown) {
      shown = flat;
      opts.onGlyph(flat);
    }
    if (elapsed >= timeline.duration) {
      finish();
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  function finish(): void {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    unsubscribe();
    voice?.silence();
    voice = null;
    if (shown !== null) opts.onGlyph(null);
    if (active === playback) active = null;
    opts.onEnd();
  }
}
