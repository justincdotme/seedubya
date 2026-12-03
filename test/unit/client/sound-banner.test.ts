import { describe, expect, it } from "vitest";
import { createSoundBanner } from "../../../src/client/ui/sound-banner";

type Step = "down" | "up" | "frame" | "run" | "suspend";

function hiddenAfter(steps: Step[]): boolean {
  let running = false;
  let hidden = false;
  let frames: Array<() => void> = [];
  const banner = createSoundBanner({
    running: () => running,
    setHidden: (value) => {
      hidden = value;
    },
    nextFrame: (fn) => {
      frames.push(fn);
    },
  });
  banner.paint();
  for (const step of steps) {
    if (step === "down") banner.pointerDown();
    else if (step === "up") banner.pointerEnd();
    else if (step === "frame") {
      const due = frames;
      frames = [];
      for (const fn of due) fn();
    } else {
      running = step === "run";
      banner.paint();
    }
  }
  return hidden;
}

describe("sound banner", () => {
  it.each<{ name: string; steps: Step[]; hidden: boolean }>([
    { name: "shows while sound is off", steps: [], hidden: false },
    { name: "hides at once when sound starts without a press, as from a key", steps: ["run"], hidden: true },
    { name: "stays while the press that turned sound on is held", steps: ["down", "run"], hidden: false },
    { name: "stays on release until the next frame, so the click lands where the press began", steps: ["down", "run", "up"], hidden: false },
    { name: "hides on the frame after release", steps: ["down", "run", "up", "frame"], hidden: true },
    { name: "hides at once when sound starts after the press has ended", steps: ["down", "up", "frame", "run"], hidden: true },
    { name: "stays when the resume was refused", steps: ["down", "up", "frame"], hidden: false },
    { name: "stays while a second press is held past the first release's frame", steps: ["down", "run", "up", "down", "frame"], hidden: false },
    { name: "shows again when sound is suspended later", steps: ["run", "suspend"], hidden: false },
  ])("$name", ({ steps, hidden }) => {
    expect(hiddenAfter(steps)).toBe(hidden);
  });
});
