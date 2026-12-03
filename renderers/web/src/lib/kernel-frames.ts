/** The clock a client kernel's port runs on: its monotonic now, and a wake `inMs` from now (answers the cancel). */
export interface KernelClock {
  now(): number;
  wakeAfter(inMs: number, fire: () => void): () => void;
}

/** The page's clock: `performance.now()` and a timer. */
export const pageClock: KernelClock = {
  now: () => performance.now(),
  wakeAfter: (inMs, fire) => {
    const timer = setTimeout(fire, inMs);
    return () => clearTimeout(timer);
  },
};
