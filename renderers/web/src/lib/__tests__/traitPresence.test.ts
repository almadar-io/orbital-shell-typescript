// @vitest-environment jsdom
/**
 * Where each trait's rendered output is, and what of it the page reports to the kernel.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTraitPresence, reportOutputs } from '../../core';

type Entry = { target: Element; isIntersecting: boolean };
let ioCallbacks: Array<(entries: Entry[]) => void> = [];
afterEach(() => { vi.unstubAllGlobals(); ioCallbacks = []; });

function stubIo(): Set<Element> {
  const observed = new Set<Element>();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: Entry[]) => void) { ioCallbacks.push(cb); }
    observe(el: Element) { observed.add(el); }
    unobserve(el: Element) { observed.delete(el); }
    disconnect() { observed.clear(); }
  });
  return observed;
}
const report = (el: Element, isIntersecting: boolean) => ioCallbacks.forEach((cb) => cb([{ target: el, isIntersecting }]));

function wrapper(...children: HTMLElement[]): HTMLElement {
  const w = document.createElement('div');
  w.style.display = 'contents';
  children.forEach((c) => w.appendChild(c));
  document.body.appendChild(w);
  return w;
}

describe('trait presence', () => {
  it('a trait with no rendered output is absent', () => {
    stubIo();
    expect(createTraitPresence().output('Spin')).toBe('absent');
  });

  it('rendered output in view is on screen; scrolled away it is off screen', () => {
    stubIo();
    const presence = createTraitPresence();
    const box = document.createElement('div');
    presence.attach('Spin', wrapper(box));
    report(box, true);
    expect(presence.output('Spin')).toBe('onScreen');
    report(box, false);
    expect(presence.output('Spin')).toBe('offScreen');
  });

  it('observes the boxes inside nested contents wrappers, not the wrappers', () => {
    const observed = stubIo();
    const presence = createTraitPresence();
    const inner = document.createElement('section');
    const nested = document.createElement('div');
    nested.style.display = 'contents';
    nested.appendChild(inner);
    const outer = wrapper(nested);
    presence.attach('Spin', outer);
    expect(observed.has(inner)).toBe(true);
    expect(observed.has(nested)).toBe(false);
  });

  it('reports each watched trait on its own, once per change', () => {
    stubIo();
    const presence = createTraitPresence();
    const sent: string[] = [];
    const reports = reportOutputs(presence, (trait, output) => sent.push(`${trait}:${output}`));
    reports.watch(['Canvas', 'Hud']);
    const a = document.createElement('div');
    presence.attach('Canvas', wrapper(a));
    report(a, true);
    report(a, true);
    expect(sent).toEqual(['Canvas:offScreen', 'Canvas:onScreen']);
    reports.watch(['Hud']);
    expect(presence.isWatched('Canvas')).toBe(false);
    reports.report(false);
    expect(presence.isWatched('Hud')).toBe(false);
    reports.report(true);
    expect(presence.isWatched('Hud')).toBe(true);
  });

  it('detaching the last output makes the trait absent again', () => {
    stubIo();
    const presence = createTraitPresence();
    const box = document.createElement('div');
    const detach = presence.attach('Spin', wrapper(box));
    report(box, false);
    detach();
    expect(presence.output('Spin')).toBe('absent');
  });

  it('watching is counted: a trait stays watched until every watcher lets go', () => {
    stubIo();
    const presence = createTraitPresence();
    const one = presence.watch(['Spin']);
    const two = presence.watch(['Spin']);
    one();
    expect(presence.isWatched('Spin')).toBe(true);
    two();
    expect(presence.isWatched('Spin')).toBe(false);
  });
});
