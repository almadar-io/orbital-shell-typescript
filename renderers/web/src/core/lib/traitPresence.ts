/**
 * Where each trait's rendered output is: `absent` when nothing it renders is mounted, `onScreen` when any of it is
 * near the viewport, `offScreen` otherwise. The kernel decides which `[visible]` ticks that pauses (EXEC-TICK-4).
 *
 * Only watched traits are tracked: `TraitScopeProvider` wraps a trait's output
 * in a layout-neutral `display: contents` element only while the trait
 * is watched, so programs without `[visible]` ticks render unchanged.
 */
import type { TraitOutput } from '@almadar/core/kernel-wire';

export interface TraitPresence {
  /** Ask for these traits' output to be tracked; returns the release. */
  watch(traits: readonly string[]): () => void;
  isWatched(trait: string): boolean;
  /** Notified when the watched set changes. */
  subscribe(listener: () => void): () => void;
  /** Track `wrapper`'s rendered boxes as `trait`'s output; returns the detach. */
  attach(trait: string, wrapper: Element): () => void;
  /** Where the trait's own output is; the kernel decides what that pauses. */
  output(trait: string): TraitOutput;
}

const NEAR_VIEWPORT = '200px';

/** The element boxes a wrapper renders, looking through `display: contents` layers. */
export function boxesOf(el: Element): Element[] {
  const out: Element[] = [];
  for (const child of Array.from(el.children)) {
    if (getComputedStyle(child).display === 'contents') out.push(...boxesOf(child));
    else out.push(child);
  }
  return out;
}

export function createTraitPresence(): TraitPresence {
  const watched = new Map<string, number>();
  const listeners = new Set<() => void>();
  const intersecting = new Map<Element, boolean>();
  const outputs = new Map<string, Set<Element>>();
  let observer: IntersectionObserver | null = null;
  const notify = (): void => { listeners.forEach((l) => l()); };

  const io = (): IntersectionObserver | null => {
    if (observer !== null || typeof IntersectionObserver === 'undefined') return observer;
    observer = new IntersectionObserver((entries) => {
      let moved = false;
      for (const entry of entries) {
        if (intersecting.get(entry.target) !== entry.isIntersecting) moved = true;
        intersecting.set(entry.target, entry.isIntersecting);
      }
      if (moved) notify();
    }, { rootMargin: NEAR_VIEWPORT });
    return observer;
  };

  return {
    watch(traits) {
      for (const t of traits) watched.set(t, (watched.get(t) ?? 0) + 1);
      notify();
      return () => {
        for (const t of traits) {
          const n = (watched.get(t) ?? 0) - 1;
          if (n > 0) watched.set(t, n);
          else watched.delete(t);
        }
        notify();
      };
    },
    isWatched: (trait) => watched.has(trait),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    attach(trait, wrapper) {
      const own = new Set<Element>();
      const all = outputs.get(trait) ?? new Set<Element>();
      outputs.set(trait, all);
      const sync = (): void => {
        const next = new Set(boxesOf(wrapper));
        let changed = false;
        for (const el of own) {
          if (next.has(el)) continue;
          changed = true;
          own.delete(el); all.delete(el); intersecting.delete(el); io()?.unobserve(el);
        }
        for (const el of next) {
          if (own.has(el)) continue;
          changed = true;
          own.add(el); all.add(el); io()?.observe(el);
        }
        if (changed) notify();
      };
      sync();
      const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(sync);
      mutations?.observe(wrapper, { childList: true });
      return () => {
        mutations?.disconnect();
        for (const el of own) { all.delete(el); intersecting.delete(el); io()?.unobserve(el); }
        own.clear();
        if (all.size === 0) outputs.delete(trait);
        notify();
      };
    },
    output(trait) {
      const boxes = outputs.get(trait);
      if (boxes === undefined || boxes.size === 0) return 'absent';
      return [...boxes].some((el) => intersecting.get(el) === true) ? 'onScreen' : 'offScreen';
    },
  };
}

let documentPresence: TraitPresence | null = null;

/** The one presence registry for this document. */
export function getTraitPresence(): TraitPresence {
  documentPresence ??= createTraitPresence();
  return documentPresence;
}

/** What reports the outputs the kernel watches: each trait's own, when it changes. */
export interface OutputReports {
  /** Watch these traits' output, in place of the traits watched before. */
  watch(traits: readonly string[]): void;
  /** Whether the page paints ticks: nothing is tracked while it doesn't. */
  report(on: boolean): void;
}

export function reportOutputs(presence: TraitPresence, send: (trait: string, output: TraitOutput) => void): OutputReports {
  let watched: readonly string[] = [];
  let reporting = true;
  let stop = (): void => undefined;
  const sent = new Map<string, TraitOutput>();
  const start = (): void => {
    if (!reporting || watched.length === 0) return;
    const traits = watched;
    const release = presence.watch(traits);
    const changed = (): void => {
      for (const trait of traits) {
        const now = presence.output(trait);
        if ((sent.get(trait) ?? 'absent') === now) continue;
        sent.set(trait, now);
        send(trait, now);
      }
    };
    const unsubscribe = presence.subscribe(changed);
    stop = () => { unsubscribe(); release(); stop = () => undefined; };
    changed();
  };
  return {
    watch: (traits) => { stop(); watched = traits; start(); },
    report: (on) => { if (on === reporting) return; stop(); reporting = on; start(); },
  };
}
