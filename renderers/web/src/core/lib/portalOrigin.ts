/**
 * Where portaled UI belongs in the page. A menu's panel is drawn in the shared portal root, away from the element that
 * opened it, so a DOM walk from a menu item never reaches the trait that rendered it. `ThemedPortal` files the opener
 * here, and every such walk goes on from it.
 */
const PORTAL_ORIGIN = 'data-portal-origin';
const GUEST_FRAME = '[data-guest-frame]';

const openers = new WeakMap<Element, () => Element | null>();

/** Files `opener` as the place `portal`'s content belongs to. */
export function filePortalOrigin(portal: Element, opener: () => Element | null): void {
  portal.setAttribute(PORTAL_ORIGIN, '');
  openers.set(portal, opener);
}

/** `el`, then the opener of the portal around it, then that opener's own, out to the element that sits in the page. */
function* placesOf(el: Element): Generator<Element> {
  let at: Element | null = el;
  while (at !== null) {
    yield at;
    const portal: Element | null = at.closest(`[${PORTAL_ORIGIN}]`);
    at = portal === null ? null : openers.get(portal)?.() ?? null;
  }
}

/** The element in the page `el` belongs to: itself, or the opener of the portal it is drawn in. */
export function placeInPage(el: Element): Element {
  let last = el;
  for (const place of placesOf(el)) last = place;
  return last;
}

/**
 * Whether a press on `target` falls outside an overlay made of `parts` (its trigger and its panel). A press in a portal
 * opened from the overlay is inside it. An embedded app never sees the presses of the app around it, so one outside the
 * guest frame the overlay was opened in is not its business either.
 */
export function pressIsOutside(target: EventTarget | null, parts: readonly (Element | null)[]): boolean {
  if (!(target instanceof Element)) return false;
  const own = parts.filter((part): part is Element => part !== null);
  if (own.length === 0) return false;
  const places = [...placesOf(target)];
  if (places.some((place) => own.some((part) => part.contains(place)))) return false;
  const frame = placeInPage(own[0]).closest(GUEST_FRAME);
  return frame === null || frame.contains(places[places.length - 1]);
}
