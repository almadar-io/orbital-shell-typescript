import { useEffect, useRef, type RefObject } from 'react';
import { pressIsOutside } from '../lib/portalOrigin';

/** Calls `onPress` when the mouse goes down outside an open overlay's `parts`: its trigger first, then its panel if it is portaled. */
export function useOutsidePress(open: boolean, parts: ReadonlyArray<RefObject<HTMLElement | null>>, onPress: () => void): void {
  const latest = useRef({ parts, onPress });
  latest.current = { parts, onPress };
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent): void => {
      const { parts: own, onPress: close } = latest.current;
      if (pressIsOutside(event.target, own.map((part) => part.current))) close();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
}
