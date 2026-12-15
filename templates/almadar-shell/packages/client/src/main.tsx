/**
 * Entry point (kernel host): reads the program's `ClientManifest` (`client.json`) while the program's `themes.css`
 * loads, then renders the App, which loads the locale catalog each route names; a prerendered
 * page stays on screen until the live page has rendered. A missing
 * manifest stops the boot with the reason: a client without its program has nothing to show.
 *
 * @packageDocumentation
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import { parseClientManifest, type JsonValue } from '@almadar/core';
import { enableLogPersistence } from '@almadar/logger';
import { App } from './App';
import { APP_ROOT } from './app-root';
import { loadProgram } from './client-program';
import { loadKernel } from './kernel-host';
import { bridgeBootLoader } from './loader-bridge';
import './index.css';

async function fetchJson(file: string): Promise<JsonValue> {
  const response = await fetch(`${APP_ROOT}${file}`);
  if (!response.ok) throw new Error(`${file}: ${response.status} ${response.statusText}`);
  const body: JsonValue = await response.json();
  return body;
}

async function boot(): Promise<void> {
  enableLogPersistence();
  const themes = linkThemes();
  const manifest = parseClientManifest(await fetchJson('client.json'));
  // The program, the kernel and its language download together as soon as the manifest names them, not each after the component that asks for it mounts.
  void loadProgram(manifest.program).catch(() => undefined);
  void loadKernel(manifest.language, manifest.islands).catch(() => undefined);
  await themes;
  bridgeBootLoader(document.body);
  mount(<App manifest={manifest} />);
}

/**
 * Link the program's `themes.css`, settled once it has loaded: the App mounts after it, because a surface resolves
 * its theme tokens on mount (a canvas reads them once) and would read none before the sheet applies.
 */
function linkThemes(): Promise<void> {
  // Root-relative, so a prerendered page keeps the address of the origin that serves it, never the prerender server's.
  const href = '/themes.css';
  const prerendered = document.head.querySelector<HTMLLinkElement>(`link[rel="stylesheet"][href="${href}"]`);
  if (prerendered?.sheet) return Promise.resolve();
  const themes = document.createElement('link');
  themes.rel = 'stylesheet';
  themes.setAttribute('href', href);
  const settledSheet = new Promise<void>((resolve) => {
    themes.addEventListener('load', () => resolve());
    themes.addEventListener('error', () => {
      console.error(`themes.css: failed to load ${themes.href}; the page renders without the program's themes`);
      resolve();
    });
  });
  document.head.append(themes);
  return settledSheet;
}

/** The live tree is shown once its main slot has content and nothing is loading: the mark `prerender.mjs` waits for. */
function settled(container: HTMLElement): boolean {
  return container.querySelector('[data-slot-mode="content"]') !== null && container.querySelector('[data-loading-state]') === null;
}

/**
 * A prerendered page stays on screen while the kernel boots: the live tree renders hidden beside it and replaces it
 * once settled. An empty `#root` (a page that was not prerendered) mounts directly.
 */
function mount(app: React.ReactElement): void {
  const root = document.getElementById('root')!;
  if (root.childElementCount === 0) {
    ReactDOM.createRoot(root).render(app);
    return;
  }
  const live = document.createElement('div');
  live.style.cssText = 'position:absolute;top:0;left:0;right:0;visibility:hidden';
  root.after(live);
  const observer = new MutationObserver(() => {
    if (!settled(live)) return;
    observer.disconnect();
    root.remove();
    live.removeAttribute('style');
    live.id = 'root';
  });
  observer.observe(live, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-loading-state', 'data-slot-mode'] });
  ReactDOM.createRoot(live).render(app);
}

void boot();
