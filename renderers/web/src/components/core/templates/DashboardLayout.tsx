'use client';
import React, { useState, useEffect, useRef, useMemo, useContext, useCallback, useId } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from '../../../core';
import type { IconInput } from '../../../core';
import { Button, Input, Badge, ThemeToggle, Avatar, useDialogBehavior } from '../../../core';
import { Box } from '../../../core';
import { HStack, VStack } from '../../../core';
import { Typography } from '../../../core';
import { TopNavItem } from "../molecules/TopNavItem";
import { Icon as AlmadarIcon } from '../../../core';
import { useAuthContext } from "../../../hooks/useAuthContext";
import { useEventBus, formatDateTime } from '../../../core';
import { useTranslate } from '../../../core';
import { useCurrentPagePath } from "../../../providers/CurrentPagePathContext";
import { useNavStack } from '../../../core';
import { PageTransition } from "../molecules/PageTransition";
import type { AssetUrl, EventEmit, EventKey } from "@almadar/core";
import { Popover } from "../molecules/Popover";
import { Menu } from "../molecules/Menu";
import { Drawer } from "../molecules/Drawer";
import { Tooltip } from "../molecules/Tooltip";
import { SlotContainedContext } from "../../../lib/slotContained";

export interface NavItem {
  label: string;
  href: string;
  /** Lucide icon component or string icon name (resolved by @almadar/ui Icon) */
  icon?: IconInput;
  badge?: string | number;
  children?: NavItem[];
}

/**
 * The single href that should read as "active" for currentPath, across the
 * whole nav tree (nav is capped at depth 2, so this walks root items + their
 * direct children only). Exact match wins outright; otherwise the LONGEST
 * prefix match wins. Without this, a parent whose own href is a literal path
 * prefix of a sibling's href (e.g. "Library" -> "/assets" next to "Versions"
 * -> "/assets/revisions") matches both independently and highlights
 * together — every nav item computing its own activeness via
 * `currentPath.startsWith(href + "/")` in isolation has no way to know a
 * more specific sibling also matched.
 */
function resolveActiveNavHref(items: NavItem[], pagePath: string): string | undefined {
  // A runtime page path can be its declared route pattern, query declaration included (`/clients?open`).
  const currentPath = pagePath.split(/[?#]/)[0];
  let best: string | undefined;
  for (const item of items) {
    for (const href of item.children?.length ? [item.href, ...item.children.map((c) => c.href)] : [item.href]) {
      if (currentPath === href) return href;
      if (currentPath.startsWith(href + "/") && (!best || href.length > best.length)) {
        best = href;
      }
    }
  }
  return best;
}

export interface NotificationItem {
  id: string;
  /** Short label shown in the dropdown row. */
  message: string;
  /** Optional secondary text. */
  description?: string;
  /** Optional ISO timestamp string. */
  createdAt?: string;
  /** Optional flag — bell badge counts items where read !== true. */
  read?: boolean;
  /** Where opening the row takes the viewer; carried in the item event's payload. */
  link?: string;
}

/** A generic top-bar action button. Domain-agnostic — consumers wire any
 *  combination (cart icon, profile, help, custom). Each entry renders as
 *  an icon button between the search bar and the notifications bell;
 *  click dispatches the configured event onto the bus. */
export interface TopBarAction {
  /** Lucide icon name or component. */
  icon: IconInput;
  /** Optional aria-label / tooltip. Falls back to `icon`. */
  label?: string;
  /** Bus event fired on click. Dispatched as `UI:{event}` with empty payload.
   *  Typed as `EventKey` so the pattern-sync detector marks `topBarActions`
   *  as `event-list` and the validator checks references against trait
   *  emit/listen sets.
   *
   *  Optional because an action may navigate instead of dispatching — see
   *  `navigatesTo`. At least one of the two should be set; an entry with
   *  neither renders an inert button. */
  event?: EventKey;
  /** Sent with `event` as `{ id }`, so one event serves several buttons (a language button sends its locale code). */
  id?: string;
  /** Destination URL. Navigates through the nav stack on click, the same mechanism
   *  `ButtonGroup` / `PageHeader` / `DocumentViewer` already use for their
   *  action descriptors — the top bar was the odd one out, which forced a
   *  navigation-only button to invent an event nothing listens for. Set
   *  alongside `event` to both dispatch and navigate. */
  navigatesTo?: string;
  /** Optional badge — number or string rendered in the corner of the icon. */
  badge?: number | string;
  /** Visual variant. Default `"default"`. */
  variant?: "default" | "primary" | "danger";
  /** Turns the button into a dropdown: picking an option sends `event` with `{ id }` of that option; the selected one is ticked. */
  options?: TopBarActionOption[];
}

export interface TopBarActionOption {
  id: string;
  label: string;
  selected?: boolean;
}

export interface DashboardUser {
  name: string;
  /** Optional — the `.lolo` viewer binding (`viewerEmail: @user.email`)
   *  compiles to `user?.email`, and an identity without an email is legal. */
  email?: string;
  avatar?: AssetUrl;
}

export interface DashboardLayoutProps {
  /** App name shown in sidebar */
  appName?: string;
  /** Where the brand link goes */
  homeHref?: string;
  /** Logo component or URL */
  logo?: React.ReactNode;
  /** Navigation items. Apps that need a Settings page should add it
   *  as a navItems entry, not depend on baked-in chrome. */
  navItems?: NavItem[];
  /** Current user info (optional - auto-populated from auth context if not
   *  provided). Accepts `null` as well as `undefined`: the `.lolo` substrate's
   *  signed-out spelling is `(if @config.viewerName {…} null)`, and the
   *  compiled path passes that `null` through verbatim. */
  user?: DashboardUser | null;
  /** Header actions (extra slots beyond bell/search/theme). */
  headerActions?: React.ReactNode;
  /** Show the top-bar search box. Default `false` — opt in by setting
   *  `searchEvent` (any truthy value implies showSearch) or this flag. */
  showSearch?: boolean;
  /** Declarative search event — fires `UI:{searchEvent}` on the bus
   *  when the user submits the search box (Enter key). Setting this
   *  implies `showSearch=true`. Use `onSearchSubmit` for direct React
   *  usage instead. */
  searchEvent?: EventEmit<{ value: string }>;
  /** React-side search submit callback. Used when the host wires the
   *  layout directly (not via render-ui pattern resolution). */
  onSearchSubmit?: (value: string) => void;
  /** Generic top-bar action buttons rendered between the search bar and
   *  the notifications bell. Each entry: `{icon, label?, event, badge?, variant?}`.
   *  Domain-agnostic — consumers add a cart icon, profile button, help-bubble,
   *  or any other top-bar action by appending entries. Empty array (default)
   *  renders nothing. */
  topBarActions?: TopBarAction[];
  /** Account-menu entries listed above Sign out (Settings, a profile page), each
   *  `{icon, label, event?, navigatesTo?, variant?}` like `topBarActions`. */
  userMenuItems?: TopBarAction[];
  /** Content fills the area edge to edge — no padding, no max width, full height
   *  (workspaces, canvases, maps). */
  fullBleed?: boolean;
  /** The top bar stays at the top while the page scrolls (default); false lets it scroll away with the page. */
  stickyHeader?: boolean;
  /** Notification list. Pass an empty array to show the bell with no
   *  badge; omit / pass null to hide the bell entirely. */
  notifications?: NotificationItem[] | null;
  /** Declarative bell click event — fires `UI:{notificationClickEvent}`
   *  on the bus with an empty payload when the user clicks the bell. */
  notificationClickEvent?: EventEmit<Record<string, never>>;
  /** Declarative event fired as `UI:{notificationItemEvent}` with `{ id, link }`
   *  when a row in the bell's dropdown is clicked. */
  notificationItemEvent?: EventEmit<{ id: string; link: string }>;
  /** The bell opens a dropdown of the notifications (default `true`); `false` makes it a plain button that only emits `UI:{notificationClickEvent}`. */
  notificationPopover?: boolean;
  /** Where the bell shows the notifications: a dropdown `popover` (default) or a right-side `drawer`. */
  notificationDisplay?: 'popover' | 'drawer';
  /** React-side bell click callback. */
  onNotificationClick?: () => void;
  /** Show the theme toggle button in the header. Default `true` —
   *  universally useful for a11y / dark mode. */
  showThemeToggle?: boolean;
  /** Custom sidebar footer (optional). When omitted, the sidebar has
   *  no footer — apps that need Settings/etc. add them via navItems. */
  sidebarFooter?: React.ReactNode;
  /** Optional content region rendered between the nav links and the footer —
   *  a page tree or any consumer navigation surface; scrolls independently
   *  and takes the sidebar's remaining height. Hidden in the collapsed rail. */
  sidebarContent?: React.ReactNode;
  /** Active path used to highlight the matching nav item. Falls back
   *  to `useCurrentPagePath()` (set by `CurrentPagePathProvider`), then
   *  to `useLocation().pathname`. Production deploys can omit it; the
   *  studio preview passes the in-frame `?page=` value so highlighting
   *  works inside the embedded playground where `pathname` would be
   *  the studio route. */
  currentPath?: string;
  /** The trait's reaction to Sign out; the program ends the session with `(auth/sign-out)` in its arm for the event. */
  onSignOut?: () => void;
  /** Layout mode. Default `"sidebar"`.
   *  - `sidebar`: Left sidebar nav + top header (classic dashboard)
   *  - `topnav`: Horizontal nav in header, no sidebar
   *  - `bottomnav`: Bottom tab bar, no sidebar
   *  - `minimal`: No nav chrome, content only
   *  - `drawer`: Sidebar nav behind a menu button at every width; content gets the full width
   *  - `rail`: An icons-only sidebar from tablet width up, with a toggle that expands it to labels (pushing the content, remembered in the browser); a menu-button drawer on phones */
  layoutMode?: "sidebar" | "topnav" | "bottomnav" | "minimal" | "drawer" | "rail";
  /** Page content rendered inside the main area */
  children?: React.ReactNode;
}

const RAIL_EXPANDED_KEY = "almadar.dashboardLayout.railExpanded";

function readRailExpanded(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(RAIL_EXPANDED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeRailExpanded(open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RAIL_EXPANDED_KEY, open ? "1" : "0");
  } catch {
    return;
  }
}

/** One size and style for every header icon button (theme, top-bar actions, bell, avatar). */
export const HEADER_ICON_BUTTON = "relative inline-flex h-9 min-w-9 items-center justify-center p-0";
export const HEADER_ICON = "h-5 w-5 text-muted-foreground";

export const DashboardLayout: React.FC<DashboardLayoutProps> = ({
  appName: appNameProp,
  homeHref = "/",
  logo,
  navItems = [],
  user: userProp,
  headerActions,
  showSearch = false,
  searchEvent,
  onSearchSubmit,
  topBarActions = [],
  userMenuItems = [],
  fullBleed = false,
  stickyHeader = true,
  notifications,
  notificationClickEvent,
  notificationItemEvent,
  notificationPopover = true,
  notificationDisplay = 'popover',
  onNotificationClick,
  showThemeToggle = true,
  sidebarFooter,
  sidebarContent,
  onSignOut: onSignOutProp,
  currentPath,
  layoutMode = "sidebar",
  children,
}) => {
  const eventBus = useEventBus();
  const navStack = useNavStack();
  const { t, locale } = useTranslate();
  const [bellOpen, setBellOpen] = useState(false);
  const appName = appNameProp ?? t("dashboard.defaultAppName");
  // Search is shown when explicitly toggled OR a searchEvent is wired.
  const searchEnabled = showSearch || Boolean(searchEvent) || Boolean(onSearchSubmit);
  // Bell is shown when notifications array is provided (even empty []).
  // null / undefined hides the bell entirely.
  const notificationsEnabled = Array.isArray(notifications);
  const unreadCount = notificationsEnabled
    ? notifications!.filter((n) => n.read !== true).length
    : 0;
  const handleSearchSubmit = (value: string) => {
    if (searchEvent) eventBus.emit(`UI:${searchEvent}`, { value });
    if (onSearchSubmit) onSearchSubmit(value);
  };
  const handleNotificationClick = () => {
    if (notificationClickEvent) eventBus.emit(`UI:${notificationClickEvent}`, {});
    if (onNotificationClick) onNotificationClick();
  };
  const handleNotificationItemClick = (item: NotificationItem) => {
    if (notificationItemEvent) eventBus.emit(`UI:${notificationItemEvent}`, { id: item.id, link: item.link ?? '' });
    setBellOpen(false);
  };
  const handleSeeAllClick = () => {
    handleNotificationClick();
    setBellOpen(false);
  };
  // Mirrors ButtonGroup.handleActionClick: dispatch and/or navigate, each
  // independently optional, so one descriptor can do either or both.
  const handleTopBarActionClick = (action: TopBarAction) => {
    if (action.event) eventBus.emit(`UI:${action.event}`, action.id !== undefined ? { id: action.id } : {});
    if (action.navigatesTo) navStack.goTo(action.navigatesTo);
  };
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarId = useId();
  const [searchOpen, setSearchOpen] = useState(false);

  // Responsive sidebar is driven by a JS-measured container width (ResizeObserver
  // on the layout root) rather than Tailwind container-query classes. The
  // open/close + tier decision then uses React state + inline styles, so
  // dismissing the drawer works in ANY consumer regardless of whether their CSS
  // build emits `@container`/`@lg/dashboard:*`/`-translate-x-full` utilities.
  // (Studio mobile/tablet preview still works — the container shrinks, the
  // observer fires.) Three tiers: full labeled sidebar ≥1024; a 64px icon RAIL
  // between 768–1024 so navigation never disappears at exactly the widths where
  // split views need room; an off-canvas drawer only on true phone widths.
  const layoutRef = useRef<HTMLDivElement>(null);
  const contained = useContext(SlotContainedContext);
  const [layoutWidth, setLayoutWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = layoutRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? el.clientWidth;
      setLayoutWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const isMobile = layoutWidth !== null && layoutWidth < 768;
  const isDrawer = layoutMode === "drawer";
  const offCanvas = isMobile || isDrawer;
  const isRailMode = layoutMode === "rail";
  const [railExpanded, setRailExpanded] = useState<boolean>(() => readRailExpanded());
  const toggleRail = useCallback(() => {
    setRailExpanded((open) => {
      writeRailExpanded(!open);
      return !open;
    });
  }, []);
  const isRail = !isDrawer && layoutWidth !== null && !isMobile && ((layoutWidth >= 768 && layoutWidth < 1024) || (isRailMode && !railExpanded));
  // Leaving mobile (e.g. preview resized up) shouldn't leave a stale open drawer.
  useEffect(() => {
    if (!offCanvas && sidebarOpen) setSidebarOpen(false);
  }, [offCanvas, sidebarOpen]);
  const location = useLocation();
  // Resolution order: explicit prop > runtime context > router pathname.
  // The studio preview wraps the playground with `CurrentPagePathProvider`
  // so the in-frame page is what NavLink matches against. "" is not a path —
  // the std-app-layout atom forwards its `currentPath : string = ""` knob
  // unconditionally, and that empty default must not shadow the context.
  const ctxPagePath = useCurrentPagePath();
  const activePath = (currentPath || undefined) ?? ctxPagePath ?? location.pathname;
  const activeHref = useMemo(() => resolveActiveNavHref(navItems, activePath), [navItems, activePath]);
  const [topNavMenuOpen, setTopNavMenuOpen] = useState(false);
  const mainRef = useRef<HTMLDivElement>(null);
  const navigatedFrom = useRef(activePath);
  useEffect(() => {
    setTopNavMenuOpen(false);
    setSidebarOpen(false);
    // A route change moves focus to the new page's content (not on first render).
    if (navigatedFrom.current !== activePath) {
      navigatedFrom.current = activePath;
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [activePath]);

  // The declared navItems label the pages they reach in the breadcrumb trail.
  const { registerNavItems } = navStack;
  useEffect(() => {
    registerNavItems(navItems);
  }, [navItems, registerNavItems]);

  // Get the user from auth context (with prop overrides)
  const { user: authUser } = useAuthContext();

  // Use props if provided, otherwise use auth context
  const user =
    userProp ||
    (authUser
      ? {
          name: authUser.displayName || authUser.email?.split("@")[0] || t("dashboard.defaultUserName"),
          email: authUser.email || "",
          avatar: authUser.photoURL || undefined,
        }
      : null);

  const handleSignOut = (): void => {
    onSignOutProp?.();
  };

  const showSidebar = layoutMode === "sidebar" || isDrawer || isRailMode;
  const sidebarRef = useRef<HTMLDivElement>(null);
  useDialogBehavior({
    open: showSidebar && offCanvas && sidebarOpen,
    containerRef: sidebarRef,
    onEscape: () => setSidebarOpen(false),
  });
  const bellBody = notificationsEnabled ? (
    <>
                        <Box className="max-h-96 overflow-y-auto">
                          {notifications!.length === 0 ? (
                            <Typography variant="small" color="muted" as="p" className="px-4 py-6 text-center">
                              {t('dashboardLayout.noNotifications')}
                            </Typography>
                          ) : (
                            notifications!.map((item) => (
                              <Button
                                key={item.id}
                                variant="ghost"
                                className="w-full justify-start items-start gap-2 px-4 py-3 text-left rounded-none h-auto"
                                onClick={() => handleNotificationItemClick(item)}
                              >
                                <Box
                                  as="span"
                                  className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', item.read !== true ? 'bg-primary' : 'bg-transparent')}
                                />
                                <VStack gap="none" className="min-w-0 flex-1">
                                  <Typography variant="small" as="span" className="text-foreground whitespace-normal break-words">{item.message}</Typography>
                                  {item.createdAt && (
                                    <Typography variant="caption" color="muted" as="span">{formatDateTime(item.createdAt, locale)}</Typography>
                                  )}
                                </VStack>
                              </Button>
                            ))
                          )}
                        </Box>
                        <Box className="border-t border-border">
                          <Button variant="ghost" className="w-full rounded-none" onClick={handleSeeAllClick}>
                            {t('dashboardLayout.seeAllNotifications')}
                          </Button>
                        </Box>
    </>
  ) : null;
  const showHeader = layoutMode !== "minimal";
  const showBottomNav = layoutMode === "bottomnav";
  const isTopNav = layoutMode === "topnav";

  return (
    <Box
      ref={layoutRef}
      // `@container/dashboard` is kept for descendant grid components that opt
      // into container queries; the sidebar's own responsiveness is JS-driven
      // (see isMobile above) so it never depends on those classes being emitted.
      className={cn(
        "@container/dashboard w-full bg-background surface-page flex flex-row items-stretch",
        // A full-bleed shell is an app frame: bound to its viewport (the preview box when contained), so a full-height child gets a real height.
        contained ? "relative" : "",
        fullBleed ? (contained ? "h-full overflow-hidden" : "h-screen overflow-hidden") : (contained ? "min-h-full" : "min-h-screen"),
      )}
    >
      <Button
        variant="link"
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-50 focus:px-3 focus:py-2 focus:bg-card focus:shadow-elevation-popover"
      >
        {t('aria.skipToContent')}
      </Button>
      {showSidebar && offCanvas && sidebarOpen && (
        <Box
          className={cn(contained ? "absolute" : "fixed", "inset-0 bg-scrim z-20")}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar — only in sidebar mode. */}
      {showSidebar && (
        <Box
          as="aside"
          ref={sidebarRef}
          id={sidebarId}
          inert={offCanvas && !sidebarOpen ? true : undefined}
          className={cn(
            "z-30 flex-shrink-0 bg-card surface-material border-e-[length:var(--border-width)] border-border",
            isRail ? "w-16" : "w-64",
            "flex flex-col",
          )}
          // Position + slide driven by inline styles (not Tailwind transform /
          // container-query classes) so the drawer reliably opens/closes in any
          // consumer. Desktop: in-flow and sticky, so the nav stays put while the page scrolls. Mobile: fixed off-canvas drawer.
          style={
            offCanvas
              ? {
                  position: contained ? "absolute" : "fixed",
                  top: 0,
                  bottom: 0,
                  left: 0,
                  transform: sidebarOpen ? "translateX(0)" : "translateX(-100%)",
                  transition: "transform 200ms ease-in-out",
                }
              : { position: "sticky", top: 0, alignSelf: "flex-start", maxHeight: "100vh", overflowY: "auto", transform: "none" }
          }
        >
          {/* Sidebar header */}
          <HStack
            align="center"
            justify={isRail ? "center" : "between"}
            className={cn("h-16 border-b-[length:var(--border-width)] border-border", isRail ? "px-2" : "px-4")}
          >
            <Link to={homeHref} className="flex items-center gap-2" title={isRail ? appName : undefined}>
              {logo || (
                <Box className="w-8 h-8 bg-primary rounded-interactive flex items-center justify-center">
                  <Typography
                    variant="small"
                    className="text-primary-foreground font-bold text-sm"
                    as="span"
                  >
                    {appName.charAt(0).toUpperCase()}
                  </Typography>
                </Box>
              )}
              {!isRail && (
                <Typography
                  variant="label"
                  className="heading-voice text-foreground"
                  as="span"
                >
                  {appName}
                </Typography>
              )}
            </Link>
            {offCanvas && (
              <Button
                variant="ghost"
                className="p-2"
                onClick={() => setSidebarOpen(false)}
                aria-label={t('aria.closePanel')}
              >
                <AlmadarIcon name="x" className="h-5 w-5" />
              </Button>
            )}
          </HStack>

          {/* Navigation */}
          <VStack
            as="nav"
            aria-label={t('aria.mainNavigation')}
            gap="none"
            className={cn(
              "py-4 space-y-1 overflow-y-auto",
              sidebarContent && !isRail ? "shrink-0" : "flex-1",
              isRail ? "px-2" : "px-3",
            )}
          >
            {navItems.map((item, itemIndex) => (
              <NavLink
                key={`${itemIndex}:${item.href}`}
                item={item}
                activeHref={activeHref}
                compact={isRail}
              />
            ))}
          </VStack>

          {/* Sidebar content region — the Notion/Confluence-style tree or any
              consumer-provided navigation surface; takes the remaining height
              with its own scroll. Hidden in the collapsed rail (no room). */}
          {sidebarContent && !isRail && (
            <Box className="flex-1 overflow-y-auto border-t-[length:var(--border-width)] border-border px-2 py-3">
              {sidebarContent}
            </Box>
          )}

          {isRailMode && !offCanvas && (
            <Box className={cn("border-t-[length:var(--border-width)] border-border py-2", isRail ? "px-2" : "px-3")}>
              <Button
                variant="ghost"
                className={cn("w-full", isRail ? "justify-center p-2" : "justify-start gap-2")}
                onClick={toggleRail}
                aria-expanded={!isRail}
                aria-label={isRail ? t("aria.expandSidebar") : t("aria.collapseSidebar")}
                title={isRail ? t("aria.expandSidebar") : t("aria.collapseSidebar")}
              >
                <AlmadarIcon name={isRail ? "panel-left-open" : "panel-left-close"} className="h-5 w-5 text-muted-foreground" />
                {!isRail && <Typography variant="small" as="span" color="muted">{t("aria.collapseSidebar")}</Typography>}
              </Button>
            </Box>
          )}

          {/* Sidebar footer — opt-in only. */}
          {sidebarFooter && (
            <Box className="p-4 border-t-[length:var(--border-width)] border-border">
              {sidebarFooter}
            </Box>
          )}
        </Box>
      )}

      {/* `min-w-0` so the column shrinks below its intrinsic content width. */}
      <VStack gap="none" className={cn("flex-1 min-w-0", fullBleed ? "h-full min-h-0" : "min-h-screen")}>
        {/* Header — hidden only in minimal mode. */}
        {showHeader && (
          <Box
            as="header"
            className={cn(stickyHeader && "sticky top-0", "z-20 pt-[env(safe-area-inset-top)] bg-card surface-material border-b-[length:var(--border-width)] border-border")}
          >
            <HStack
              align="center"
              justify="between"
              className="h-16 px-3 @sm/dashboard:px-4 gap-2 @sm/dashboard:gap-4"
            >
              {/* Mobile menu button — only in sidebar mode. */}
              {showSidebar && offCanvas && (
                <Button
                  variant="ghost"
                  className="p-2 rounded-interactive hover:bg-muted text-muted-foreground touch-manipulation min-h-[44px] min-w-[44px] flex items-center justify-center"
                  onClick={() => setSidebarOpen(true)}
                  aria-label={t('aria.openSidebar')}
                  aria-expanded={sidebarOpen}
                  aria-controls={sidebarId}
                >
                  <AlmadarIcon name="menu" className="h-5 w-5" />
                </Button>
              )}

              {isTopNav && isMobile && (
                <Button
                  variant="ghost"
                  className="p-2 rounded-interactive hover:bg-muted text-muted-foreground touch-manipulation min-h-[44px] min-w-[44px] flex items-center justify-center"
                  onClick={() => setTopNavMenuOpen(true)}
                  aria-label={t('aria.openMenu')}
                  aria-expanded={topNavMenuOpen}
                >
                  <AlmadarIcon name="menu" className="h-5 w-5" />
                </Button>
              )}

              {/* Phone app bar names the app; it gives way to an open search. */}
              {isMobile && !searchOpen && (
                <Link to={homeHref} className="flex flex-1 min-w-0 items-center gap-2">
                  {logo}
                  <Typography variant="label" weight="medium" truncate className="min-w-0 text-foreground" as="span">
                    {appName}
                  </Typography>
                </Link>
              )}

              {/* Drawer mode on a wide screen: the brand sits beside the menu button. */}
              {isDrawer && !isMobile && (
                <Link to={homeHref} className="flex items-center gap-2 shrink-0">
                  {logo}
                  <Typography variant="label" className="heading-voice text-foreground" as="span">
                    {appName}
                  </Typography>
                </Link>
              )}

              {/* Topnav horizontal nav — replaces sidebar. */}
              {isTopNav && !isMobile && (
                <HStack
                  as="nav"
                  aria-label={t('aria.mainNavigation')}
                  align="center"
                  gap="none"
                  className="flex items-center gap-1 overflow-x-auto"
                >
                  <Link to={homeHref} className="flex items-center gap-2 mr-3 shrink-0">
                    {logo || (
                      <Box className="w-7 h-7 bg-primary rounded-interactive flex items-center justify-center">
                        <Typography
                          variant="small"
                          className="text-primary-foreground font-bold text-xs"
                          as="span"
                        >
                          {appName.charAt(0).toUpperCase()}
                        </Typography>
                      </Box>
                    )}
                    <Typography
                      variant="label"
                      className="heading-voice text-foreground"
                      as="span"
                    >
                      {appName}
                    </Typography>
                  </Link>
                  {navItems.map((item, itemIndex) => (
                    <TopNavItem
                      key={`${itemIndex}:${item.href}`}
                      item={item}
                      activeHref={activeHref}
                      tone="solid"
                    />
                  ))}
                </HStack>
              )}

              {/* On phones search collapses to an icon that expands the field; capped width on `xl+`. */}
              {searchEnabled && (
                <Box
                  data-dashboard-search
                  className={cn(
                    "flex-1 min-w-0",
                    isMobile && !searchOpen ? "hidden" : "block",
                  )}
                >
                  <Input
                    type="search"
                    icon="search"
                    placeholder={t('common.search')}
                    className="w-full"
                    autoFocus={isMobile && searchOpen}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        handleSearchSubmit((e.target as HTMLInputElement).value);
                      } else if (e.key === 'Escape' && isMobile) {
                        setSearchOpen(false);
                      }
                    }}
                  />
                </Box>
              )}
              {searchEnabled && isMobile && (
                <Button
                  variant="ghost"
                  icon={searchOpen ? "x" : "search"}
                  onClick={() => setSearchOpen((open) => !open)}
                  aria-label={t('aria.search')}
                  aria-expanded={searchOpen}
                  className="shrink-0 min-h-[44px] min-w-[44px]"
                />
              )}
              {/* Without the built-in search, the header slot (an app's own search box) takes the free width; on a phone it gets its own row below. */}
              {!searchEnabled && !isMobile && (
                <Box
                  data-dashboard-header-slot
                  className="flex-1 min-w-0 overflow-hidden flex items-center gap-2 [&>:first-child]:flex-1 [&>:first-child]:min-w-0 [&>.slot-content:first-child>*]:flex-1 [&>.slot-content:first-child>*]:min-w-0"
                >
                  {headerActions}
                </Box>
              )}

              {/* Right side */}
              <HStack data-dashboard-controls align="center" gap="xs" className="shrink-0">
                {searchEnabled && headerActions}

                {/* Theme Toggle — opt-out via showThemeToggle={false}. */}
                {showThemeToggle && <ThemeToggle className={HEADER_ICON_BUTTON} />}

                {/* Generic top-bar actions — consumer-supplied. */}
                {topBarActions.map((action, idx) => action.options && action.options.length > 0 ? (
                  <Menu
                    key={`${action.event ?? 'options'}-${idx}`}
                    position="bottom-end"
                    trigger={
                      <Button variant="ghost" className={HEADER_ICON_BUTTON} aria-label={action.label ?? (typeof action.icon === 'string' ? action.icon : undefined)}>
                        <AlmadarIcon icon={action.icon} className={HEADER_ICON} />
                      </Button>
                    }
                    items={action.options.map((option) => ({
                      id: option.id,
                      label: option.label,
                      icon: option.selected ? 'check' : undefined,
                      onClick: () => { if (action.event) eventBus.emit(`UI:${action.event}`, { id: option.id }); },
                    }))}
                  />
                ) : (
                  <Button
                    key={`${action.event ?? action.navigatesTo ?? 'action'}-${idx}`}
                    variant="ghost"
                    className={HEADER_ICON_BUTTON}
                    onClick={() => handleTopBarActionClick(action)}
                    aria-label={action.label ?? (typeof action.icon === 'string' ? action.icon : undefined)}
                  >
                    <AlmadarIcon icon={action.icon} className={HEADER_ICON} />
                    {action.badge !== undefined && action.badge !== null && action.badge !== 0 && action.badge !== '' && (
                      <Box
                        as="span"
                        className={cn(
                          "absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-xs font-semibold flex items-center justify-center",
                          action.variant === "danger" ? "bg-error text-error-foreground" : action.variant === "primary" ? "bg-primary text-primary-foreground" : "bg-foreground text-background"
                        )}
                      >
                        {action.badge}
                      </Box>
                    )}
                  </Button>
                ))}

                {/* Notifications */}
                {notificationsEnabled && (
                  notificationPopover && notificationDisplay === 'popover' ? (
                  <Popover
                    position="bottom"
                    showArrow={false}
                    open={bellOpen}
                    onOpenChange={setBellOpen}
                    className="w-80 !p-0"
                    aria-label={t('common.notifications')}
                    content={
                      <VStack gap="none" className="w-full">
                        <Box className="px-4 py-3 border-b border-border">
                          <Typography variant="small" weight="medium" as="p">{t('common.notifications')}</Typography>
                        </Box>
                        {bellBody}
                      </VStack>
                    }
                  >
                    <Button
                      variant="ghost"
                      className={HEADER_ICON_BUTTON}
                      aria-label={t('common.notifications')}
                    >
                      <AlmadarIcon name="bell" className={HEADER_ICON} />
                      {unreadCount > 0 && (
                        <Box
                          as="span"
                          className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-error rounded-full text-xs font-semibold text-error-foreground flex items-center justify-center"
                        >
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </Box>
                      )}
                    </Button>
                  </Popover>
                  ) : (
                    <Button
                      variant="ghost"
                      className={HEADER_ICON_BUTTON}
                      aria-label={t('common.notifications')}
                      onClick={notificationPopover && notificationDisplay === 'drawer' ? () => setBellOpen(true) : handleNotificationClick}
                    >
                      <AlmadarIcon name="bell" className={HEADER_ICON} />
                      {unreadCount > 0 && (
                        <Box
                          as="span"
                          className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-error rounded-full text-xs font-semibold text-error-foreground flex items-center justify-center"
                        >
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </Box>
                      )}
                    </Button>
                  )
                )}

                {/* User menu — `user.name` is read unguarded below, so a
                    partial user object must not open this branch. */}
                {user?.name && (
                  <Menu
                    position="bottom-end"
                    header={
                      <VStack gap="none">
                        <Typography variant="small" weight="medium" as="p">{user.name}</Typography>
                        {user.email && <Typography variant="caption" color="muted" as="p">{user.email}</Typography>}
                      </VStack>
                    }
                    trigger={
                      <Button variant="ghost" className={cn(HEADER_ICON_BUTTON, "w-auto gap-2 px-1.5")}>
                        <Avatar
                          src={user.avatar}
                          alt={user.name}
                          initials={user.name
                            .split(" ")
                            .map((n) => n[0])
                            .join("")
                            .substring(0, 2)}
                          size="sm"
                        />
                        <Typography variant="small" weight="medium" as="span" className="hidden @sm/dashboard:block text-foreground">
                          {user.name}
                        </Typography>
                        <AlmadarIcon name="chevron-down" className="hidden @sm/dashboard:block h-4 w-4 text-muted-foreground" />
                      </Button>
                    }
                    items={[
                      ...userMenuItems.map((action, idx) => ({
                        id: `${action.event ?? action.navigatesTo ?? 'entry'}-${idx}`,
                        label: action.label ?? '',
                        icon: action.icon,
                        variant: action.variant === 'danger' ? 'danger' as const : undefined,
                        onClick: () => handleTopBarActionClick(action),
                      })),
                      { id: 'sign-out', label: t('auth.signOut'), icon: 'log-out', variant: 'danger', onClick: () => handleSignOut?.() },
                    ]}
                  />
                )}
              </HStack>
            </HStack>
            {!searchEnabled && isMobile && headerActions && (
              <Box
                data-dashboard-header-slot
                className="px-3 pb-2 min-w-0 overflow-hidden flex items-center justify-end gap-2"
              >
                {headerActions}
              </Box>
            )}
          </Box>
        )}

        {notificationsEnabled && notificationPopover && notificationDisplay === 'drawer' && (
          <Drawer
            isOpen={bellOpen}
            onClose={() => setBellOpen(false)}
            title={t('common.notifications')}
            position="right"
          >
            <VStack gap="none" className="w-full">
              {bellBody}
            </VStack>
          </Drawer>
        )}

        {isTopNav && isMobile && (
          <Drawer
            isOpen={topNavMenuOpen}
            onClose={() => setTopNavMenuOpen(false)}
            title={appName}
            position="left"
          >
            <VStack as="nav" aria-label={t('aria.mainNavigation')} gap="none" className="space-y-1">
              {navItems.map((item, itemIndex) => (
                <NavLink key={`${itemIndex}:${item.href}`} item={item} activeHref={activeHref} />
              ))}
            </VStack>
          </Drawer>
        )}

        <Box
          as="main"
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className={cn(
            fullBleed ? "flex-1 min-h-0 flex flex-col overflow-y-auto focus:outline-none" : "flex-1 p-3 @sm/dashboard:p-4 @md/dashboard:p-6 focus:outline-none",
            // Reserve space for the fixed bottom nav so content isn't
            // hidden under the tab bar.
            showBottomNav && "pb-[calc(5rem+env(safe-area-inset-bottom))]",
            // The end of main reserves the floating action button's footprint on every page length (main stretches to the window, so a short page keeps the strip too); with a bottom nav the button also clears the tab bar.
            "[:root:has([data-pattern=floating-action-button])_&]:pb-24",
            showBottomNav && "[:root:has([data-pattern=floating-action-button])_&]:pb-[calc(9rem+env(safe-area-inset-bottom))]",
          )}
        >
          <PageTransition locationKey={activePath} className={fullBleed ? "w-full flex-1 min-h-0 flex flex-col" : "mx-auto w-full max-w-[1440px]"}>{children}</PageTransition>
        </Box>

        {/* Bottom nav — only in bottomnav mode. Fixed to viewport bottom
            so the tab bar stays anchored regardless of content scroll
            position (canonical mobile tab-bar pattern). Sidebar and
            bottomnav layoutModes are mutually exclusive, so `inset-x-0`
            is safe — it cannot collide with the sidebar's left rail. */}
        {showBottomNav && (
          <Box
            as="nav"
            aria-label={t('aria.mainNavigation')}
            className={cn(contained ? "absolute" : "fixed", "bottom-0 inset-x-0 z-20 pb-[env(safe-area-inset-bottom)] bg-card surface-material border-t-[length:var(--border-width)] border-border")}
          >
            <HStack align="center" justify="around" className="h-16 px-2">
              {navItems.map((item, itemIndex) => (
                <NavLinkBottom
                  key={`${itemIndex}:${item.href}`}
                  item={item}
                  activeHref={activeHref}
                />
              ))}
            </HStack>
          </Box>
        )}
      </VStack>
    </Box>
  );
};

DashboardLayout.displayName = "DashboardLayout";

// NavLink component
const NavLink: React.FC<{ item: NavItem; activeHref?: string; compact?: boolean }> = ({
  item,
  activeHref,
  compact = false,
}) => {
  const hasChildren = !!item.children?.length;
  const childActive = hasChildren && item.children!.some((child) => child.href === activeHref);
  const isActive = item.href === activeHref || childActive;
  // Starts expanded when a child route is already active, so landing on a
  // nested page doesn't hide the group it belongs to.
  const [open, setOpen] = useState(childActive);
  const contained = useContext(SlotContainedContext);

  const iconClassName = cn(
    "h-5 w-5",
    isActive
      ? "text-primary-foreground"
      : "text-muted-foreground",
  );

  // Rail mode: the item collapses to its icon — label becomes the tooltip and
  // accessible name, a badge rides the icon's corner so counts stay visible.
  // An icon-less item shows its label's first letter so it never disappears.
  if (compact) {
    if (hasChildren) {
      return (
        <Box className="relative">
          <Tooltip content={item.label} position="right">
          <Button
            variant="ghost"
            aria-label={item.label}
            aria-expanded={open}
            className={cn(
              "flex items-center justify-center w-full px-2 py-2 rounded-interactive transition-colors",
              isActive
                ? "bg-primary text-primary-foreground shadow-elevation-interactive"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            onClick={() => setOpen(!open)}
          >
            <Box as="span" className="relative inline-flex">
              {item.icon ? (
                typeof item.icon === 'string'
                  ? <AlmadarIcon name={item.icon} className={iconClassName} />
                  : <item.icon className={iconClassName} />
              ) : (
                <Typography variant="small" className="font-semibold" as="span">
                  {item.label.charAt(0).toUpperCase()}
                </Typography>
              )}
              {item.badge && (
                <Badge
                  variant={isActive ? "primary" : "default"}
                  size="sm"
                  className="absolute -top-2 -right-2 px-1 py-0 text-[10px] leading-4"
                >
                  {item.badge}
                </Badge>
              )}
            </Box>
          </Button>
          </Tooltip>

          {open && (
            <>
              <Box className={cn(contained ? "absolute" : "fixed", "inset-0 z-20")} onClick={() => setOpen(false)} />
              <Box className="absolute left-full top-0 ml-2 w-48 bg-card surface-material rounded-container shadow-elevation-popover border border-border py-1 z-30">
                {item.children!.map((child, childIndex) => {
                  const childIsActive = child.href === activeHref;
                  return (
                    <Link
                      key={`${childIndex}:${child.href}`}
                      to={child.href}
                      aria-current={child.href === activeHref ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "flex items-center gap-2 px-3 py-2 text-sm transition-colors",
                        childIsActive
                          ? "bg-muted text-foreground font-medium"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {child.icon && (
                        typeof child.icon === 'string'
                          ? <AlmadarIcon name={child.icon} className="h-4 w-4" />
                          : <child.icon className="h-4 w-4" />
                      )}
                      <Typography variant="small" className="flex-1" as="span">
                        {child.label}
                      </Typography>
                      {child.badge && (
                        <Badge variant={childIsActive ? "primary" : "default"} size="sm">
                          {child.badge}
                        </Badge>
                      )}
                    </Link>
                  );
                })}
              </Box>
            </>
          )}
        </Box>
      );
    }

    return (
      <Tooltip content={item.label} position="right">
      <Link
        to={item.href}
        aria-current={item.href === activeHref ? "page" : undefined}
        aria-label={item.label}
        className={cn(
          "flex items-center justify-center px-2 py-2 rounded-interactive transition-colors",
          isActive
            ? "bg-primary text-primary-foreground shadow-elevation-interactive"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <Box as="span" className="relative inline-flex">
          {item.icon ? (
            typeof item.icon === 'string'
              ? <AlmadarIcon name={item.icon} className={iconClassName} />
              : <item.icon className={iconClassName} />
          ) : (
            <Typography variant="small" className="font-semibold" as="span">
              {item.label.charAt(0).toUpperCase()}
            </Typography>
          )}
          {item.badge && (
            <Badge
              variant={isActive ? "primary" : "default"}
              size="sm"
              className="absolute -top-2 -right-2 px-1 py-0 text-[10px] leading-4"
            >
              {item.badge}
            </Badge>
          )}
        </Box>
      </Link>
      </Tooltip>
    );
  }

  if (hasChildren) {
    return (
      <Box>
        <Button
          variant="ghost"
          aria-expanded={open}
          className={cn(
            "flex items-center gap-3 w-full min-h-0 border-0 px-3 py-2 rounded-interactive text-sm font-medium transition-colors",
            isActive
              ? "bg-primary text-primary-foreground shadow-elevation-interactive"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
          onClick={() => setOpen(!open)}
        >
          <Box data-nav-row className="flex flex-1 min-w-0 items-center gap-3">
          {item.icon && (
            typeof item.icon === 'string'
              ? <AlmadarIcon name={item.icon} className={iconClassName} />
              : <item.icon className={iconClassName} />
          )}
          <Typography
            variant="small"
            color={isActive ? 'inherit' : 'primary'}
            className="flex-1 text-left"
            as="span"
          >
            {item.label}
          </Typography>
          {item.badge && (
            <Badge variant={isActive ? "primary" : "default"} size="sm">
              {item.badge}
            </Badge>
          )}
          <AlmadarIcon
            name="chevron-down"
            className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")}
          />
          </Box>
        </Button>

        {open && (
          <VStack
            gap="none"
            className="mt-1 ml-4 pl-4 border-s-[length:var(--border-width)] border-border space-y-1"
          >
            {item.children!.map((child, childIndex) => {
              const childIsActive = child.href === activeHref;
              return (
                <Link
                  key={`${childIndex}:${child.href}`}
                  to={child.href}
                  aria-current={child.href === activeHref ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 px-3 py-1.5 rounded-interactive text-sm transition-colors",
                    childIsActive
                      ? "bg-primary text-primary-foreground shadow-elevation-interactive"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {child.icon && (
                    typeof child.icon === 'string'
                      ? <AlmadarIcon name={child.icon} className="h-4 w-4" />
                      : <child.icon className="h-4 w-4" />
                  )}
                  <Typography
                    variant="small"
                    color={childIsActive ? 'inherit' : 'primary'}
                    className="flex-1"
                    as="span"
                  >
                    {child.label}
                  </Typography>
                  {child.badge && (
                    <Badge variant={childIsActive ? "primary" : "default"} size="sm">
                      {child.badge}
                    </Badge>
                  )}
                </Link>
              );
            })}
          </VStack>
        )}
      </Box>
    );
  }

  return (
    <Link
      to={item.href}
      aria-current={item.href === activeHref ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 px-3 py-2 rounded-interactive text-sm font-medium transition-colors",
        isActive
          ? "bg-primary text-primary-foreground shadow-elevation-interactive"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {item.icon && (
        typeof item.icon === 'string'
          ? <AlmadarIcon name={item.icon} className={iconClassName} />
          : <item.icon className={iconClassName} />
      )}
      <Typography
        variant="small"
        color={isActive ? 'inherit' : 'primary'}
        className="flex-1"
        as="span"
      >
        {item.label}
      </Typography>
      {item.badge && (
        <Badge variant={isActive ? "primary" : "default"} size="sm">
          {item.badge}
        </Badge>
      )}
    </Link>
  );
};

NavLink.displayName = "NavLink";

// Topnav nav link — compact horizontal style
// Bottom nav link — icon-only with label below (mobile tab bar style).
// `children` is intentionally not rendered here: a fixed-height tab bar has
// no room for a flyout, and mobile tab bars are a flat-only pattern.
const NavLinkBottom: React.FC<{ item: NavItem; activeHref?: string }> = ({
  item,
  activeHref,
}) => {
  const isActive = item.href === activeHref;

  const iconClassName = cn(
    "h-5 w-5",
    isActive
      ? "text-primary"
      : "text-muted-foreground",
  );

  return (
    <Link
      to={item.href}
      aria-current={item.href === activeHref ? "page" : undefined}
      className="flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-interactive transition-colors flex-1 min-w-0"
    >
      {item.icon && (
        typeof item.icon === 'string'
          ? <AlmadarIcon name={item.icon} className={iconClassName} />
          : <item.icon className={iconClassName} />
      )}
      <Typography
        variant="caption"
        className={cn(
          "text-xs leading-tight truncate max-w-full",
          isActive ? "text-primary font-medium" : "text-muted-foreground",
        )}
        as="span"
      >
        {item.label}
      </Typography>
      {item.badge && (
        <Badge variant={isActive ? "primary" : "default"} size="sm" className="text-xs px-1 py-0 min-w-0">
          {item.badge}
        </Badge>
      )}
    </Link>
  );
};

NavLinkBottom.displayName = "NavLinkBottom";
