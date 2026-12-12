'use client';
/**
 * NavStackProvider: a view of the trail the kernel keeps (EXEC-NAV-1). The host hands it the open page's trail, root
 * first, and the doors back into the kernel: a navigation, the `navigate-back` step, the open page's label and the app
 * shell's navigation items. It derives nothing.
 */

import React, { createContext, useContext, useMemo, useRef } from 'react';
import type { NavStackEntry } from '@almadar/core';

/** A navigation item the app shell declares; nested items label their pages like their parents. */
export interface NavItemDecl {
  href: string;
  label: string;
  children?: readonly NavItemDecl[];
}

export interface NavStackApi {
  /** The open page's trail, root first, the open page last (empty when no orbital owns the page). */
  entries: readonly NavStackEntry[];
  /** True when the trail has an entry before the open page. */
  canGoBack: boolean;
  /** The `navigate-back` step: the kernel opens the entry before the open page. */
  back: () => void;
  /** Open an entry of the trail, or any other path (a breadcrumb or row click). */
  goTo: (href: string) => void;
  /** Name the open page's entry with the loaded record's title. */
  setCurrentLabel: (label: string) => void;
  /** The app shell's declared navigation items: a page reached by one shows that item's label in the trail. */
  registerNavItems: (items: readonly NavItemDecl[]) => void;
}

/** Inert default: patterns render safely outside a provider (verification harness, isolated stories). */
const INERT: NavStackApi = {
  entries: [],
  canGoBack: false,
  back: () => undefined,
  goTo: () => undefined,
  setCurrentLabel: () => undefined,
  registerNavItems: () => undefined,
};

const NavStackContext = createContext<NavStackApi>(INERT);

export function isInertNavStack(api: NavStackApi): boolean {
  return api === INERT;
}

export function useNavStack(): NavStackApi {
  return useContext(NavStackContext);
}

export interface NavStackProviderProps {
  /** The open page's trail as the kernel answered it. */
  trail: readonly NavStackEntry[];
  /** Open `path` (the host posts it to the kernel). */
  navigate: (path: string) => void;
  /** Post the `navigate-back` step. */
  back: () => void;
  /** Post the open page's label. */
  navLabel: (label: string) => void;
  /** Post the app shell's navigation items, nested ones beside their parents. */
  navItems: (items: readonly NavStackEntry[]) => void;
  children: React.ReactNode;
}

function flattened(items: readonly NavItemDecl[]): NavStackEntry[] {
  return items.flatMap((item) => [{ href: item.href, label: item.label }, ...flattened(item.children ?? [])]);
}

function sameEntries(a: readonly NavStackEntry[], b: readonly NavStackEntry[]): boolean {
  return a.length === b.length && a.every((entry, i) => entry.href === b[i].href && entry.label === b[i].label);
}

export const NavStackProvider: React.FC<NavStackProviderProps> = ({ trail, navigate, back, navLabel, navItems, children }) => {
  // The doors stay the same functions while the trail changes, so a pattern that posts from an effect posts once.
  const doors = useRef({ navigate, back, navLabel, navItems });
  doors.current = { navigate, back, navLabel, navItems };
  const posted = useRef<{ open?: string; label?: string; items?: readonly NavStackEntry[] }>({});
  const open = trail[trail.length - 1]?.href;
  if (posted.current.open !== open) posted.current = { ...posted.current, open, label: undefined };
  const stable = useMemo(
    () => ({
      back: () => doors.current.back(),
      goTo: (href: string) => doors.current.navigate(href),
      setCurrentLabel: (label: string) => {
        if (posted.current.label === label) return;
        posted.current.label = label;
        doors.current.navLabel(label);
      },
      registerNavItems: (items: readonly NavItemDecl[]) => {
        const flat = flattened(items);
        if (posted.current.items !== undefined && sameEntries(posted.current.items, flat)) return;
        posted.current.items = flat;
        doors.current.navItems(flat);
      },
    }),
    [],
  );
  const api = useMemo<NavStackApi>(() => ({ entries: trail, canGoBack: trail.length > 1, ...stable }), [trail, stable]);
  return <NavStackContext.Provider value={api}>{children}</NavStackContext.Provider>;
};

NavStackProvider.displayName = 'NavStackProvider';
