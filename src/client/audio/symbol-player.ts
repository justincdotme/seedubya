import { timing, type Speeds } from "../../shared/timing";
import { createVoice, playTone, type Audio, type Voice } from "./context";
import { INITIAL_SYMBOL_STATE, LEAD, RAMP, scheduleSymbols, type SymbolState } from "./schedule";

export type SymbolPlayer = {
  feed(symbols: string): void;
  busy(): boolean;
  stop(): void;
  dispose(): void;
};

type Reveal = { at: number; symbol: string };

export function createSymbolPlayer(
  audio: Audio,
  bus: "own" | "incoming",
  opts: { speeds(): Speeds; toneHz(): number; onReveal(symbols: string): void; onIdle(): void },
): SymbolPlayer {
  let state: SymbolState = INITIAL_SYMBOL_STATE;
  let queue: Reveal[] = [];
  let soundEnd = 0;
  let voice: Voice | null = null;
  let voiceHz = 0;
  let retired: Voice[] = [];
  let frame: number | null = null;
  let clockRunning = audio.running();
  const unsubscribe = audio.onStateChange(retime);

  function voiceFor(hz: number): Voice | null {
    if (voice && voiceHz === hz) return voice;
    // A tone change applies only to what is scheduled from now on, so the old voice plays out.
    if (voice) {
      voice.stop(soundEnd + RAMP);
      retired.push(voice);
    }
    voice = createVoice(audio, bus, hz);
    voiceHz = hz;
    return voice;
  }

  function schedule(symbols: string): void {
    const scheduled = scheduleSymbols(symbols, audio.now(), state, timing(opts.speeds()), LEAD);
    state = scheduled.state;
    const target = audio.running() ? voiceFor(opts.toneHz()) : null;
    let tone = 0;
    let brk = 0;
    for (const symbol of symbols) {
      if (symbol === "." || symbol === "-") {
        const span = scheduled.tones[tone++];
        if (!span) continue;
        if (target) playTone(target.gain, span);
        queue.push({ at: span.on, symbol });
        soundEnd = Math.max(soundEnd, span.off);
      } else if (symbol === " " || symbol === "/") {
        const at = scheduled.glyphEnds[brk++];
        if (at !== undefined) queue.push({ at, symbol });
      }
    }
  }

  function tick(): void {
    frame = null;
    const now = audio.now();
    let due = "";
    for (let next = queue[0]; next && next.at <= now; next = queue[0]) {
      due += next.symbol;
      queue.shift();
    }
    if (due) opts.onReveal(due);
    if (queue.length > 0 || now < soundEnd) {
      frame = requestAnimationFrame(tick);
      return;
    }
    retired = [];
    opts.onIdle();
  }

  function start(): void {
    if (frame === null) frame = requestAnimationFrame(tick);
  }

  function drain(): string {
    const rest = queue.map((reveal) => reveal.symbol).join("");
    queue = [];
    state = INITIAL_SYMBOL_STATE;
    soundEnd = 0;
    for (const old of retired) old.silence();
    retired = [];
    voice?.silence();
    voice = null;
    return rest;
  }

  function retime(): void {
    if (audio.running() === clockRunning) return;
    clockRunning = audio.running();
    // Times on the old clock mean nothing on the new one, so what has not sounded is scheduled again.
    const rest = drain();
    if (rest) {
      schedule(rest);
      start();
    }
  }

  function stop(): void {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    // The card still shows everything that arrived, even what did not get to sound.
    const rest = drain();
    if (rest) opts.onReveal(rest);
    opts.onIdle();
  }

  return {
    feed(symbols) {
      schedule(symbols);
      start();
    },
    busy: () => queue.length > 0 || audio.now() < soundEnd,
    stop,
    dispose() {
      stop();
      unsubscribe();
    },
  };
}
