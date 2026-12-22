import { isInertNavStack, type NavStackApi } from '../providers/NavStackContext';

/** Follow an href: an in-page `#anchor` scrolls to it; anything else goes through the nav stack, whose kernel decides whether it leaves the app (or loads when there is none). */
export function followHref(href: string, navStack: NavStackApi): void {
  if (href.startsWith('#')) {
    const target = document.getElementById(decodeURIComponent(href.slice(1)));
    target?.scrollIntoView({ behavior: 'smooth' });
    // Move focus with the view (skip links): focus() is a no-op on unfocusable targets.
    target?.focus({ preventScroll: true });
  } else if (isInertNavStack(navStack)) {
    window.location.assign(href);
  } else {
    navStack.goTo(href);
  }
}
