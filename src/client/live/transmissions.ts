const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const TX_LENGTH = 12;

export function newTx(random: () => number): string {
  let tx = "";
  for (let i = 0; i < TX_LENGTH; i++) tx += ALPHABET.charAt(Math.floor(random() * ALPHABET.length));
  return tx;
}

// A tx never contains a colon, so the last colon always marks where the connection id ends.
export function txKey(conn: string, tx: string): string {
  return `${conn}:${tx}`;
}

// The Station answers a tx it already stored with that stored message, so only an unchanged resend may reuse one.
export function resendTx<M extends object>(kept: (M & { tx: string }) | null, next: M, random: () => number): string {
  if (kept === null) return newTx(random);
  const unchanged = (Object.keys(next) as Array<keyof M>).every((key) => kept[key] === next[key]);
  return unchanged ? kept.tx : newTx(random);
}
