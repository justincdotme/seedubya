// The API reports expiry once, so a view that subscribes later must still learn of it (spec 7, 19).
export type Expiry = { expire(): void; expired(): boolean; onExpired(listener: () => void): () => void };

export function createExpiry(): Expiry {
  let done = false;
  const listeners = new Set<() => void>();
  return {
    expire() {
      if (done) return;
      done = true;
      const pending = [...listeners];
      listeners.clear();
      for (const listener of pending) listener();
    },
    expired: () => done,
    // A late listener runs synchronously, before the caller can open a socket after subscribing.
    onExpired(listener) {
      if (done) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
