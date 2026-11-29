import type { Api } from "./api";

export type Activity = { contact(): void; nudge(): void };

export function createActivity(deps: { api: Api; now(): number; timeoutMinutes(): number }): Activity {
  let lastContact = Number.NEGATIVE_INFINITY;
  let inFlight = false;
  return {
    contact() {
      lastContact = deps.now();
    },
    nudge() {
      if (inFlight || deps.now() - lastContact <= (deps.timeoutMinutes() * 60_000) / 2) return;
      // Only a successful call is contact, so the flag is what keeps a burst of input to one request.
      inFlight = true;
      void deps.api.activity().finally(() => {
        inFlight = false;
      });
    },
  };
}
