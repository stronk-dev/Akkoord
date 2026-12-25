/**
 * Remembers when an on-demand load last failed, so a draw that loads what it
 * shows (a bandmate's page title, a song's remarks) does not ask again at once
 * when the answer is offline, a 404 or a 5xx. Pair it with "redraw only on
 * success": a failed load leaves the page as it is and is tried again after
 * the backoff, at the next draw.
 */
export const FAIL_BACKOFF = 30_000;

export interface FailGate {
  /** May this key be asked now: never failed, or failed longer than the backoff ago. */
  mayTry(key: string): boolean;
  /** The load for this key failed now. */
  fail(key: string): void;
  /** The load for this key succeeded: forget its failure. */
  ok(key: string): void;
  /** Forget every failure (back online, another band). */
  clear(): void;
}

export function failGate(backoff = FAIL_BACKOFF, now: () => number = () => Date.now()): FailGate {
  const failed = new Map<string, number>();
  return {
    mayTry(key) { const t = failed.get(key); return t === undefined || now() - t >= backoff },
    fail(key) { failed.set(key, now()) },
    ok(key) { failed.delete(key) },
    clear() { failed.clear() },
  };
}
