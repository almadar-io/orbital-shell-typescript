/**
 * A page's declared boot loader (`[data-orb-loader]`, a `LoadingState untilReady`) leaves with its page. On an in-app
 * switch the next page's program may still be loading, so a copy of the leaving loader stays in the document until the
 * next page's own loader mounts, or a shell page that draws at once (`[data-orb-settled]`, the sign-in page) arrives. The copy carries the loader's own rule, which shows it only while no scene canvas is
 * ready and no settled page draws without one, so it never covers a page that has arrived.
 *
 * @packageDocumentation
 */

const LOADER = '[data-orb-loader]';
const BRIDGE = 'data-orb-loader-bridge';
const SETTLED = '[data-orb-settled]';
const STATIC = '[data-orb-boot-static]';

function loadersIn(nodes: NodeList): Element[] {
  const found: Element[] = [];
  nodes.forEach((node) => {
    if (!(node instanceof Element) || node.hasAttribute(BRIDGE)) return;
    if (node.matches(LOADER)) found.push(node);
    found.push(...Array.from(node.querySelectorAll(LOADER)).filter((el) => !el.hasAttribute(BRIDGE)));
  });
  return found;
}

function settledIn(nodes: NodeList): boolean {
  return Array.from(nodes).some((node) => node instanceof Element && (node.matches(SETTLED) || node.querySelector(SETTLED) !== null));
}

/** Watch `scope` for the page loader leaving and arriving; returns the stop. */
export function bridgeBootLoader(scope: HTMLElement): () => void {
  // A page the box served carries the declared loader as static HTML (`data-orb-boot-static`): it stays, like a bridged copy, until the live loader or a settled page arrives.
  let bridge: Element | null = scope.querySelector(STATIC);
  bridge?.querySelectorAll(LOADER).forEach((el) => el.setAttribute(BRIDGE, ''));
  const drop = (): void => {
    bridge?.remove();
    bridge = null;
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const left = loadersIn(record.removedNodes);
      const arrived = loadersIn(record.addedNodes);
      if (arrived.length > 0 || settledIn(record.addedNodes)) drop();
      const leaving = left[left.length - 1];
      if (leaving !== undefined && arrived.length === 0 && scope.querySelector(`${LOADER}:not([${BRIDGE}])`) === null && scope.querySelector(SETTLED) === null) {
        drop();
        const copy = leaving.cloneNode(true);
        if (copy instanceof Element) {
          copy.setAttribute(BRIDGE, '');
          copy.removeAttribute('id');
          // The document may already read the next page's direction; the copy keeps its own text's.
          copy.setAttribute('dir', 'auto');
          scope.append(copy);
          bridge = copy;
        }
      }
    }
  });
  observer.observe(scope, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    drop();
  };
}
