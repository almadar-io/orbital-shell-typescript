import { useEffect, useMemo } from 'react';
import type { EventKey } from '@almadar/core';
import { useEventBus } from '../core/hooks/useEventBus';
import { resolveKeyMapEvent } from '../lib/keyMapEvent';
import { useInAwaitedDrawing } from '../providers/AwaitedDrawingContext';

export interface KeyMapOptions {
  /** A held key emits once: the browser's auto-repeat keydowns are dropped. */
  ignoreRepeat?: boolean;
  /** A keydown a nearer handler already prevented is not routed. */
  ignoreHandled?: boolean;
}

/**
 * Keyboard → semantic events: a keydown/keyup whose `e.code` (optionally `Mod+`/`Shift+`/`Alt+`
 * prefixed) is in the map emits `UI:{event}` on the bus — the same contract as the game canvases'
 * `keyMap`. Window-scoped, so no focus gate; keystrokes inside inputs never route.
 * A window that loses the keyboard never hears the release of a held key, so its key-up event is
 * sent when that happens: nobody keeps walking behind another window.
 */
export function useKeyMapEvents(keyMap: Record<string, EventKey> | undefined, keyUpMap: Record<string, EventKey> | undefined, options: KeyMapOptions = {}): void {
  const eventBus = useEventBus();
  const awaited = useInAwaitedDrawing();
  const { ignoreRepeat = false, ignoreHandled = false } = options;
  // Keyed by content: a parent passing a fresh literal each render must not re-attach the
  // listeners every frame and drop the keys that land in the gap.
  const keyMapKey = keyMap ? JSON.stringify(keyMap) : null;
  const keyUpMapKey = keyUpMap ? JSON.stringify(keyUpMap) : null;
  const stableKeyMap = useMemo(() => keyMap, [keyMapKey]);
  const stableKeyUpMap = useMemo(() => keyUpMap, [keyUpMapKey]);

  useEffect(() => {
    if (awaited || (!stableKeyMap && !stableKeyUpMap)) return;
    const held = new Map<string, EventKey>();
    const onDown = (e: KeyboardEvent) => {
      if (ignoreHandled && e.defaultPrevented) return;
      const up = resolveKeyMapEvent(stableKeyUpMap, e);
      if (up) held.set(e.code, up);
      const ev = resolveKeyMapEvent(stableKeyMap, e);
      if (ev) {
        if (!(ignoreRepeat && e.repeat)) eventBus.emit(`UI:${ev}`, {});
        e.preventDefault();
      }
    };
    const onUp = (e: KeyboardEvent) => {
      held.delete(e.code);
      const ev = resolveKeyMapEvent(stableKeyUpMap, e);
      if (ev) eventBus.emit(`UI:${ev}`, {});
    };
    const releaseAll = () => {
      for (const up of held.values()) eventBus.emit(`UI:${up}`, {});
      held.clear();
    };
    window.addEventListener('blur', releaseAll);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('blur', releaseAll);
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [stableKeyMap, stableKeyUpMap, ignoreRepeat, ignoreHandled, eventBus, awaited]);
}
