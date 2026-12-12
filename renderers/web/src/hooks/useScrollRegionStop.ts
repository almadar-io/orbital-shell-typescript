import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

interface Watch {
  el: HTMLElement;
  resize: ResizeObserver | null;
  mutation: MutationObserver;
}

/** `0` (a keyboard tab stop) only while the element's content overflows, otherwise `undefined`; re-measured on resize and content change, and follows the element when it mounts later. */
export function useScrollRegionStop(ref: RefObject<HTMLElement | null>): 0 | undefined {
  const [overflowing, setOverflowing] = useState(false);
  const watchRef = useRef<Watch | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const watch = watchRef.current;
    if (watch !== null && watch.el === el) return;
    if (watch !== null) {
      watch.resize?.disconnect();
      watch.mutation.disconnect();
      watchRef.current = null;
    }
    if (el === null) {
      setOverflowing(false);
      return;
    }
    const measure = () => setOverflowing(el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight);
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const observe = () => {
      resize?.disconnect();
      resize?.observe(el);
      for (const child of Array.from(el.children)) resize?.observe(child);
    };
    const mutation = new MutationObserver(() => {
      observe();
      measure();
    });
    mutation.observe(el, { childList: true });
    observe();
    measure();
    watchRef.current = { el, resize, mutation };
  });

  useLayoutEffect(
    () => () => {
      watchRef.current?.resize?.disconnect();
      watchRef.current?.mutation.disconnect();
      watchRef.current = null;
    },
    [],
  );

  return overflowing ? 0 : undefined;
}
