/**
 * A host's side of the kernel's navigation (EXEC-ENDPOINT-3, EXEC-NAV-1): it posts what the person did (the first
 * path, a link, the navigate effect, `navigate-back`, a changed address) and what the host's auth provider says of its
 * credential, and follows each page the kernel opens. The kernel resolves the route, the not-found page, the access
 * verdict, the history step and the trail; the host keeps none of them.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrbitalDefinition, OrbitalSchema } from '@almadar/core';
import type { Crumb, HostCredential } from '@almadar/core/kernel-wire';
import { createLogger } from '@almadar/logger';
import type { KernelClient, Opened, PageOut, UnansweredNotice } from '../lib/kernel-client';

const log = createLogger('almadar:ui:port-navigation');

export interface PortNavigationOptions {
  /** The program (its schema, or its orbitals): a new one is a new kernel and port, so navigation starts again. */
  program: OrbitalSchema | readonly OrbitalDefinition[] | null;
  /** The path the host's address names; absent: the kernel's first page. A later change opens it. */
  path?: string;
  /** What the host's auth provider says of its credential. */
  credential: HostCredential;
  /** The auth provider's id of the signed-in user, told with a held credential as its raw `subject`. */
  viewerId?: string;
  /** A page opened: the host applies its history step to its address. */
  onPage?: (page: PageOut) => void;
  /** The kernel answered a navigation with an address outside the app. */
  onExternal?: (address: string) => void;
  /** The kernel opened the host's own sign-in screen, with the path to return to and the screen's own path. */
  onSignIn?: (returnTo: string | undefined, path: string) => void;
  /** The settled viewer changed: the host starts its program afresh at `path`, on a new kernel (EXEC-IDENTITY-4). */
  onViewerChanged: (path: string | undefined) => void;
  /** Set only by a host that owns the browser address: reads the path the address now names; each `popstate` posts it as a location. */
  readAddress?: () => string | undefined;
  /** A path no page and no not-found page answers. */
  onUnmatched?: (path: string) => void;
}

/** The page shown, with the navigation whose mount it paints and the path it was mounted at: an address rewritten in place changes `page` alone. */
export interface ShownPage {
  page: PageOut;
  opened: Opened;
  mountedPath: string;
}

export interface PortNavigation {
  /** Null until the first page opens. */
  shown: ShownPage | null;
  /** Why the last page asked for did not open, as the kernel said it; absent once a page opens. */
  failure: string | undefined;
  /** The kernel's notice for a post that got no usable answer; absent once a page opens or a later request succeeds. */
  notice: UnansweredNotice | undefined;
  /** The notice's Try again. */
  retry: () => void;
  /** The open page's trail, root first. */
  trail: readonly Crumb[];
  /** Hand each page's kernel client here (`useTraitStateMachine`'s `onClient`). */
  onClient: (client: KernelClient) => void;
  navigate: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void;
  navigateBack: () => void;
  navLabel: (label: string) => void;
  navItems: (items: readonly Crumb[]) => void;
  /** The viewer is about to open `path` (the pointer reached a link): the kernel reads its lazy program ahead. */
  prefetch: (path: string) => void;
}

export function usePortNavigation(options: PortNavigationOptions): PortNavigation {
  const { program, path, credential, viewerId } = options;
  const [shown, setShown] = useState<ShownPage | null>(null);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [trail, setTrail] = useState<readonly Crumb[]>([]);
  const [notice, setNotice] = useState<UnansweredNotice | undefined>(undefined);
  const [client, setClient] = useState<KernelClient | null>(null);
  const clientRef = useRef<KernelClient | null>(null);
  // Every page's client posts to the program's one port: the first one starts it, later ones only replace the door.
  // Each post goes through the newest client, so the port answers asks with that client's transport and store.
  const onClient = useCallback((next: KernelClient) => {
    clientRef.current = next;
    setClient((held) => held ?? next);
  }, []);

  const startedOn = useRef<string | undefined | null>(null);
  const [startedFor, setStartedFor] = useState(program);
  if (startedFor !== program) {
    setStartedFor(program);
    setClient(null);
    setShown(null);
    setFailure(undefined);
    setTrail([]);
    setNotice(undefined);
    startedOn.current = null;
  }

  const hooks = useRef(options);
  hooks.current = options;
  const shownPath = useRef<string | undefined>(undefined);
  // A navigation no view took before this host went away holds back nobody's work on a kernel others keep using.
  const untaken = useRef<Opened[]>([]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // React's development double effects mount again in the same task.
      queueMicrotask(() => {
        if (!mounted.current) for (const opened of untaken.current.splice(0)) opened.release();
      });
    };
  }, []);
  const follow = useCallback((opened: Opened) => {
    untaken.current = [...untaken.current.filter((earlier) => earlier.waiting()), opened];
    void opened.external.then((address) => { if (address !== undefined) hooks.current.onExternal?.(address); });
    void opened.page.then((page) => {
      log.debug('follow:page', { path: page?.path ?? null, page: page?.page ?? null });
      if (page === undefined || page.hostSignIn || page.page === undefined) opened.release();
      if (page === undefined) {
        const reason = opened.failure();
        if (reason !== undefined) {
          log.error('page-open-failed', { error: reason });
          setFailure(reason);
        }
        return;
      }
      setFailure(undefined);
      if (!page.rewritten) setNotice(undefined);
      if (page.hostSignIn) {
        const returnTo = page.params.returnTo;
        // The host's address follows to here: it is told once, not posted back as a new location.
        shownPath.current = page.path;
        hooks.current.onSignIn?.(typeof returnTo === 'string' ? returnTo : undefined, page.path);
        return;
      }
      if (page.page === undefined) {
        hooks.current.onUnmatched?.(page.path);
        return;
      }
      shownPath.current = page.path;
      if (page.rewritten) {
        opened.release();
        setShown((held) => (held === null ? held : { ...held, page }));
      } else {
        setShown({ page, opened, mountedPath: page.path });
      }
      setTrail(page.trail);
      hooks.current.onPage?.(page);
    });
  }, []);

  useEffect(() => client?.onOpened(follow), [client, follow]);
  useEffect(() => client?.onUnanswered(setNotice), [client]);
  useEffect(() => client?.onTrail(setTrail), [client]);
  // Heard before the credential is posted, so the change it causes has a listener.
  useEffect(() => client?.onViewerChanged((to) => hooks.current.onViewerChanged(to)), [client]);
  useEffect(() => {
    if (client === null) return;
    follow((clientRef.current ?? client).open({ kind: 'credential', credential, ...(credential === 'held' && viewerId !== undefined ? { subject: viewerId } : {}) }));
  }, [client, credential, viewerId, follow]);

  // The first page opens once a client exists; afterwards the address is followed only when the host changes it.
  useEffect(() => {
    if (client === null || startedOn.current === path) return;
    const first = startedOn.current === null;
    startedOn.current = path;
    if (!first && path === shownPath.current) return;
    follow((clientRef.current ?? client).open(path === undefined ? { kind: 'start' } : { kind: 'location', path }));
  }, [client, path, follow]);

  const owned = options.readAddress !== undefined;
  useEffect(() => {
    if (!owned || client === null) return;
    const onPopState = () => {
      const address = hooks.current.readAddress?.();
      if (address === undefined) return;
      follow((clientRef.current ?? client).open({ kind: 'location', path: address }));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [owned, client, follow]);

  const navigate = useCallback((to: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => {
    const current = clientRef.current;
    if (current === null) return;
    follow(current.open({
      kind: 'navigate',
      path: to,
      ...(params !== undefined ? { params } : {}),
      ...(crumb !== undefined && crumb !== '' ? { crumb } : {}),
      ...(replace !== undefined ? { replace } : {}),
    }));
  }, [follow]);
  const navigateBack = useCallback(() => {
    const current = clientRef.current;
    if (current !== null) follow(current.open({ kind: 'navigateBack' }));
  }, [follow]);
  const retry = useCallback(() => {
    const current = clientRef.current;
    if (current === null) return;
    setNotice(undefined);
    follow(current.open({ kind: 'reopen' }));
  }, [follow]);
  const navLabel = useCallback((label: string) => clientRef.current?.navLabel(label), []);
  const navItems = useCallback((items: readonly Crumb[]) => clientRef.current?.navItems(items), []);
  const prefetch = useCallback((to: string) => clientRef.current?.prefetch(to), []);

  return { shown, failure, notice, retry, trail, onClient, navigate, navigateBack, navLabel, navItems, prefetch };
}
