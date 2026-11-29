import { backoffRandom, now, utc } from "#clock";
import { transport } from "#transport";
import { createApp, type App } from "./app";
import { createAudio } from "./audio/context";
import { createPreviewLock, type AppContext } from "./context";
import { createAutoAdjust } from "./keying/adjust";
import { createActivity, type Activity } from "./net/activity";
import { createApi } from "./net/api";
import { createSettingsStore, type StorageLike } from "./settings";
import { createStore } from "./store";

// Reading window.localStorage throws in some private windows and when site data is blocked (spec 19).
function localStorageOrNull(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let app: App | null = null;
let activity: Activity | null = null;
const expiredListeners = new Set<() => void>();
const api = createApi(transport, {
  onExpired: () => {
    app?.expired();
    for (const listener of expiredListeners) listener();
  },
  onContact: () => activity?.contact(),
});
const store = createStore(api);
activity = createActivity({ api, now: () => performance.now(), timeoutMinutes: () => store.state.onlineTimeoutMinutes });
const settings = createSettingsStore(localStorageOrNull());

const ctx: AppContext = {
  api,
  store,
  settings,
  audio: createAudio(),
  transport,
  activity,
  autoAdjust: createAutoAdjust(settings, () => performance.now()),
  now,
  utc,
  backoffRandom,
  previewLock: createPreviewLock(),
  onExpired(listener) {
    expiredListeners.add(listener);
    return () => {
      expiredListeners.delete(listener);
    };
  },
};

app = createApp(ctx);
void app.boot();
