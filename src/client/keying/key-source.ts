import { isKeyDown, isKeyUp, type KeyBinding } from "./binding";

export type KeyEdge = { down: boolean; ts: number };
export type KeySource = { start(onEdge: (edge: KeyEdge) => void): void; stop(): void };

export function screenKey(el: HTMLElement): KeySource {
  let active: number | null = null;
  let emit: ((edge: KeyEdge) => void) | null = null;

  const release = (pointerId?: number): void => {
    if (active === null || (pointerId !== undefined && pointerId !== active)) return;
    active = null;
    el.classList.remove("is-down");
    emit?.({ down: false, ts: performance.now() });
  };
  const onDown = (e: PointerEvent): void => {
    if (active !== null) return;
    e.preventDefault();
    active = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that ended before capture throws here; pointerup, blur and hidden still release the key.
    }
    el.classList.add("is-down");
    emit?.({ down: true, ts: performance.now() });
  };
  const onPointerEnd = (e: PointerEvent): void => release(e.pointerId);
  const onBlur = (): void => release();
  const onVisibility = (): void => {
    if (document.hidden) release();
  };
  const onMenu = (e: Event): void => e.preventDefault();

  return {
    start(onEdge) {
      emit = onEdge;
      el.addEventListener("pointerdown", onDown);
      el.addEventListener("pointerup", onPointerEnd);
      el.addEventListener("pointercancel", onPointerEnd);
      el.addEventListener("lostpointercapture", onPointerEnd);
      el.addEventListener("contextmenu", onMenu);
      window.addEventListener("blur", onBlur);
      document.addEventListener("visibilitychange", onVisibility);
    },
    stop() {
      release();
      emit = null;
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onPointerEnd);
      el.removeEventListener("pointercancel", onPointerEnd);
      el.removeEventListener("lostpointercapture", onPointerEnd);
      el.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

export function keyboardKey(opts: { binding(): KeyBinding; enabled(): boolean; keyEl(): HTMLElement | null }): KeySource {
  let held = false;
  let emit: ((edge: KeyEdge) => void) | null = null;

  const release = (): void => {
    if (!held) return;
    held = false;
    opts.keyEl()?.classList.remove("is-down");
    emit?.({ down: false, ts: performance.now() });
  };
  const onDown = (e: KeyboardEvent): void => {
    if (!opts.enabled()) return;
    const combo = { code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey, repeat: false };
    if (!isKeyDown(combo, opts.binding())) return;
    e.preventDefault();
    if (e.repeat || held) return;
    held = true;
    opts.keyEl()?.classList.add("is-down");
    emit?.({ down: true, ts: performance.now() });
  };
  const onUp = (e: KeyboardEvent): void => {
    if (!held || !isKeyUp(e, opts.binding())) return;
    e.preventDefault();
    release();
  };
  const onVisibility = (): void => {
    if (document.hidden) release();
  };

  return {
    start(onEdge) {
      emit = onEdge;
      window.addEventListener("keydown", onDown, true);
      window.addEventListener("keyup", onUp, true);
      window.addEventListener("blur", release);
      document.addEventListener("visibilitychange", onVisibility);
    },
    stop() {
      release();
      emit = null;
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
