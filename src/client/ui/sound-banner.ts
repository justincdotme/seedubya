export type SoundBanner = { pointerDown(): void; pointerEnd(): void; paint(): void };

// Hiding the banner under a press would pull the page up beneath the finger, so the release's click would land on something else.
export function createSoundBanner(deps: { running(): boolean; setHidden(hidden: boolean): void; nextFrame(fn: () => void): void }): SoundBanner {
  let press = 0;
  let held = false;
  const paint = (): void => deps.setHidden(deps.running() && !held);
  return {
    pointerDown() {
      press += 1;
      held = true;
    },
    pointerEnd() {
      if (!held) return;
      const ended = press;
      deps.nextFrame(() => {
        if (ended !== press) return;
        held = false;
        paint();
      });
    },
    paint,
  };
}
