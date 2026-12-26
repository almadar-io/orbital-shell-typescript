/**
 * Helpers for prerender.mjs, shared with route-documents.mjs: where a route's
 * HTML lands, and the sitemap/robots files for the routes.json manifest.
 */
import path from 'node:path';

export { documentFiles, routeFile, sitemap, robots } from './route-documents.mjs';

/**
 * Whether the page is ready to be written: its route's traits have mounted (`data-orb-mounted`, so a page with no canvas
 * yet is not taken for one with none) and every scene canvas on it has said its program laid the scene out
 * (`data-orb-ready`, set by the canvas once it has drawn a frame the program marked `ready`). Runs inside the page, so it
 * closes over nothing.
 */
export function scenesReady() {
  return document.querySelector('[data-orb-mounted]') !== null
    && [...document.querySelectorAll('.orbital-scene-canvas')].every((scene) => scene.getAttribute('data-orb-ready') === 'true');
}

/** What each error card of a trait that failed to start says; `testId` is core's `TRAIT_MOUNT_ERROR_TESTID`. Runs inside the page, so it closes over nothing. */
export function startFailures(testId) {
  return [...document.querySelectorAll(`[data-testid="${testId}"]`)].map((card) => card.textContent);
}

/**
 * The page as the written document: a detached copy with every ready and mounted mark removed, so the document is the
 * page before it boots (its laid-out text, never the marks) and the live canvas cannot put the mark back before it is serialized.
 * Runs inside the page, so it closes over nothing.
 */
export function readySnapshot() {
  const root = document.documentElement.cloneNode(true);
  root.querySelectorAll('[data-orb-ready]').forEach((el) => el.removeAttribute('data-orb-ready'));
  root.querySelectorAll('[data-orb-mounted]').forEach((el) => el.removeAttribute('data-orb-mounted'));
  // The booting shell replaces a marked portal root's content instead of portalling beside it (portalRoot.ts).
  root.querySelector('#ui-slot-portal-root')?.setAttribute('data-orb-prerendered', '');
  return '<!DOCTYPE html>' + root.outerHTML;
}

/** A written document must never name the prerender server: a public page that loads from 127.0.0.1 asks the visitor for local network access. */
export function leaksLocalOrigin(html, localOrigin) {
  return html.includes(localOrigin);
}

// A page compiled with --shell-origin loads its scripts and wasm from the shell origin, which the prerender serves from the
// local web-shell folder instead (the build is not published yet). Null when the URL is not on that origin or leaves the folder.
export function shellFile(url, shellOrigin, shellDir) {
  const base = shellOrigin.replace(/\/+$/, '');
  if (!url.startsWith(`${base}/`)) return null;
  const rel = decodeURIComponent(url.slice(base.length).split(/[?#]/)[0]);
  const root = path.resolve(shellDir);
  const file = path.resolve(root, `.${rel}`);
  return file.startsWith(`${root}${path.sep}`) ? file : null;
}
