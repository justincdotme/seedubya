import type { Api } from "./api";

export type Activity = { contact(): void; nudge(): void; ping(): void };

export function createActivity(deps: { api: Api; now(): number; timeoutMinutes(): number }): Activity {
  let lastContact = Number.NEGATIVE_INFINITY;
  let inFlight = false;
  // Only a successful call is contact, so the flag is what keeps a burst of input, or a ping beside it, to one request.
  function send(): void {
    if (inFlight) return;
    inFlight = true;
    void deps.api.activity().finally(() => {
      inFlight = false;
    });
  }
  return {
    contact() {
      lastContact = deps.now();
    },
    nudge() {
      if (deps.now() - lastContact <= (deps.timeoutMinutes() * 60_000) / 2) return;
      send();
    },
    // Received frames count as contact but do not refresh activity on the server, so a listener's ping skips the age check.
    ping() {
      send();
    },
  };
}
