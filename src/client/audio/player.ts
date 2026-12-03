import type { Words } from "../../shared/morse";
import { buildTimeline, type Speeds } from "../../shared/timing";
import { createVoice, playTone, type Audio, type Voice } from "./context";
import { LEAD, RAMP, tonesFrom } from "./schedule";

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
  let elapsed = -LEAD;
  let clockRunning = audio.running();
  let voice = scheduleFrom(elapsed);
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
    for (const tone of tonesFrom(timeline, startAt, startAt + offset)) playTone(created.gain, tone);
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
    if (elapsed >= timeline.duration) {
      finish();
      return;
    }
    const span = timeline.glyphs.find((glyph) => elapsed >= glyph.start && elapsed < glyph.end);
    const flat = span ? span.flat : null;
    if (flat !== shown) {
      shown = flat;
      opts.onGlyph(flat);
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
    opts.onGlyph(null);
    if (active === playback) active = null;
    opts.onEnd();
  }
}
