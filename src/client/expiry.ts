// The API reports the end of a session once, so a view that subscribes later must still learn of it.
export type SessionEnd = "expired" | "not_member";
export type Expiry = {
  expire(why?: SessionEnd): void;
  expired(): boolean;
  onExpired(listener: (why: SessionEnd) => void): () => void;
};

export function createExpiry(): Expiry {
  let ended: SessionEnd | null = null;
  const listeners = new Set<(why: SessionEnd) => void>();
  return {
    expire(why = "expired") {
      if (ended !== null) return;
      ended = why;
      const pending = [...listeners];
      listeners.clear();
      for (const listener of pending) listener(why);
    },
    expired: () => ended !== null,
    // A late listener runs synchronously, before the caller can open a socket after subscribing.
    onExpired(listener) {
      if (ended !== null) {
        listener(ended);
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
