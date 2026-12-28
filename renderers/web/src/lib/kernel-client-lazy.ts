/**
 * The kernel client behind a dynamic import: the adapter code is fetched only when a circuit runs the
 * kernel engine, so a host on the default `'js'` engine ships none of it. Calls made before the chunk
 * arrives are held and replayed in call order.
 *
 * @packageDocumentation
 */
import type { KernelClient, KernelClientOptions, Opened } from './kernel-client';
import type { KernelInstance } from './kernel-wire';

type KernelClientModule = typeof import('./kernel-client');

let fetched: KernelClientModule | undefined;

/** Ends the streams a discarded instance opened; before the chunk arrives no client exists to have opened one. */
export function closeKernelStreams(instance: Promise<KernelInstance>): void {
  fetched?.closeInstanceStreams(instance);
}

export function createLazyKernelClient(opts: KernelClientOptions): KernelClient {
  // Once the chunk is here a client is made at once, so a page's successor client takes over its views in the same commit.
  let loaded: KernelClient | undefined = fetched?.createKernelClient(opts);
  const client = loaded !== undefined
    ? Promise.resolve(loaded)
    : import('./kernel-client').then((m) => {
      fetched = m;
      return (loaded = m.createKernelClient(opts));
    });
  client.catch(() => undefined);
  const hold = (start: (c: KernelClient) => () => void): () => void => {
    if (loaded !== undefined) return start(loaded);
    let stop: (() => void) | undefined;
    let stopped = false;
    void client.then((c) => { if (!stopped) stop = start(c); });
    return () => { stopped = true; stop?.(); };
  };
  return {
    store: opts.store,
    dispatch: (request, hooks) => client.then((c) => c.dispatch(request, hooks)),
    dispatchMount: (seeds, hooks, base) => client.then((c) => c.dispatchMount(seeds, hooks, base)),
    routeMounts: (routePath) => client.then((c) => c.routeMounts(routePath)),
    pageCircuit: (page, route) => client.then((c) => c.pageCircuit(page, route)),
    enter: (routePath, mountKey, traits) => client.then((c) => c.enter(routePath, mountKey, traits)),
    leave: () => client.then((c) => c.leave()),
    emit: (emitted, onResponse) => client.then((c) => c.emit(emitted, onResponse)),
    viewerLocale: (locale) => client.then((c) => c.viewerLocale(locale)),
    startFrames: (onFrame) => hold((c) => c.startFrames(onFrame)),
    feed: (onFolded, onServer) => hold((c) => c.feed(onFolded, onServer)),
    traitState: (traitName) => loaded?.traitState(traitName),
    sessionTheme: () => loaded?.sessionTheme(),
    sessionLocale: () => loaded?.sessionLocale(),
    sessionViewer: () => loaded?.sessionViewer(),
    traitConfig: (traitName) => loaded?.traitConfig(traitName),
    traitSurface: (traitName) => loaded?.traitSurface(traitName),
    traceStream: (traits, onItem, options) => hold((c) => c.traceStream(traits, onItem, options)),
    open: (message) => {
      let made: Opened | undefined;
      const inner = client.then((c) => (made = c.open(message)));
      return { page: inner.then((opened) => opened.page), external: inner.then((opened) => opened.external), failure: () => made?.failure(), attach: (sink) => { void inner.then((opened) => opened.attach(sink)); }, release: () => { void inner.then((opened) => opened.release()); }, waiting: () => made?.waiting() ?? true };
    },
    mountOpened: (opened, hooks) => client.then((c) => c.mountOpened(opened, hooks)),
    onOpened: (listener) => hold((c) => c.onOpened(listener)),
    navLabel: (label) => { void client.then((c) => c.navLabel(label)); },
    prefetch: (path) => { void client.then((c) => c.prefetch(path)); },
    hostAsker: () => {
      if (loaded === undefined) throw new Error('a host ask before the kernel client loaded');
      return loaded.hostAsker();
    },
    hostAsked: (op, succeeded) => { void client.then((c) => c.hostAsked(op, succeeded)); },
    navItems: (items) => { void client.then((c) => c.navItems(items)); },
    onTrail: (listener) => hold((c) => c.onTrail(listener)),
    onViewerChanged: (listener) => hold((c) => c.onViewerChanged(listener)),
    onUnanswered: (listener) => hold((c) => c.onUnanswered(listener)),
  };
}
