/** The clock a client kernel's port runs on: its monotonic now, a wake `inMs` from now and one at the next picture (each answers the cancel). */
export interface KernelClock {
  now(): number;
  wakeAfter(inMs: number, fire: () => void): () => void;
  wakeAtPicture(fire: () => void): () => void;
}

/** The page's clock: `performance.now()`, a timer and the browser's picture callback. */
export const pageClock: KernelClock = {
  now: () => performance.now(),
  wakeAfter: (inMs, fire) => {
    const timer = setTimeout(fire, inMs);
    return () => clearTimeout(timer);
  },
  wakeAtPicture: (fire) => {
    const asked = requestAnimationFrame(fire);
    return () => cancelAnimationFrame(asked);
  },
};
