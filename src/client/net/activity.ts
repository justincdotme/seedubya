import type { Api } from "./api";

export type Activity = { contact(): void; nudge(): void };

export function createActivity(deps: { api: Api; now(): number; timeoutMinutes(): number }): Activity {
  let lastContact = Number.NEGATIVE_INFINITY;
  return {
    contact() {
      lastContact = deps.now();
    },
    nudge() {
      if (deps.now() - lastContact <= (deps.timeoutMinutes() * 60_000) / 2) return;
      // Counting the call as contact before it returns keeps a burst of input to one request.
      lastContact = deps.now();
      void deps.api.activity();
    },
  };
}
