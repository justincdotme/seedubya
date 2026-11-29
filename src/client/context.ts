import type { Audio } from "./audio/context";
import type { SessionEnd } from "./expiry";
import type { AutoAdjust } from "./keying/adjust";
import type { Activity } from "./net/activity";
import type { Api } from "./net/api";
import type { Transport } from "./net/transport";
import type { Route } from "./route";
import type { SettingsStore } from "./settings";
import type { Store } from "./store";

// The settings sheet and the live room both offer PREVIEW; only the live room knows whether a draft is open (spec 16.2).
export type PreviewLock = { locked(): boolean; set(check: (() => boolean) | null): void };

export function createPreviewLock(): PreviewLock {
  let check: (() => boolean) | null = null;
  return {
    locked: () => check?.() ?? false,
    set(next) {
      check = next;
    },
  };
}

export type AppContext = {
  api: Api;
  store: Store;
  settings: SettingsStore;
  audio: Audio;
  transport: Transport;
  activity: Activity;
  autoAdjust: AutoAdjust;
  now(): number;
  utc: boolean;
  backoffRandom(): number;
  previewLock: PreviewLock;
  expired(): boolean;
  // The room socket cannot see an expiry or lost membership that an API call reported, so it closes itself from here (spec 7).
  // A listener added after expiry runs at once, so a view mounted under the banner never connects.
  onExpired(listener: (why: SessionEnd) => void): () => void;
};

export type View = { update(route: Route): void; destroy(): void };
