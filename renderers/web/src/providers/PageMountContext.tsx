'use client';
/**
 * PageMountContext — which mount of the open page is painted. The kernel mounts a page again without its address
 * changing (a picked language, EXEC-SEED-9) and every trait starts over; a canvas reports its size, direction and
 * motion once to the program that mounted it, so it belongs to one mount.
 *
 * @packageDocumentation
 */

import { createContext, useContext } from 'react';

export const PageMountContext = createContext(0);

export function usePageMount(): number {
  return useContext(PageMountContext);
}
