'use client';

/**
 * OrbPreview Component
 *
 * Renders a live preview of an Orbital schema (.orb program).
 * Uses static imports (no lazy loading) to ensure all providers,
 * hooks, and components share the same module instances.
 *
 * Usage:
 *   <OrbPreview schema={orbJsonStringOrObject} />
 *   <OrbPreview schema={schema} serverUrl="/api/orbitals" />
 *
 * @packageDocumentation
 */

import { registerHostSignOut, registerHostSignIn, registerHostConsent } from '../lib/host-actions';
import type { HostConsentAnswer, HostConsentRequest, HostSignInAnswer, HostSignInRequest } from '@almadar/shell-runtime/kernel/host';
import React, { createContext, useContext, useEffect, useMemo, useCallback, useRef, useState } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { HostHrefBaseProbe, useInAppLinkInterceptor } from '../lib/inAppLinks';
import { useArbitraryClassStyles } from '../providers/ArbitraryClassCompiler';
import { Box } from '../core';
import { Typography } from '../core';
import { OrbitalProvider } from '../providers/OrbitalProvider';
import { CurrentPagePathProvider } from '../providers/CurrentPagePathContext';
import { VerificationProvider } from '../providers/VerificationProvider';
import { UISlotProvider, useUISlots } from '../providers/UISlotContext';
import { UISlotRenderer } from '../components/core/organisms/UISlotRenderer';
import { useTranslate } from '../core';
import { FormatLocale, I18nProvider, createTranslate } from '../core/hooks/useTranslate';
import { routeLocaleValue } from './routeLocale';
import type { OrbitalSchema, EntityData, OrbitalDefinition, ThemeRef, LazyPage, ViewerAuthority, SchemaMetadata } from '@almadar/core';
import { orbitalInlineEntities, storesRowsInBrowser, isHostSignInRoute, notFoundPage, localeDirection } from '@almadar/core';
import { isAbsoluteHref, matchPathAmong } from '../core';
import { useTraitStateMachine } from '../hooks/useTraitStateMachine';
import { EntitySchemaProvider } from '../providers/EntitySchemaContext';
import { UserProvider } from '../providers/UserContext';
import { EntityBindingContext } from '../providers/EntityBindingContext';
import { AwaitingSkeletonContext } from '../providers/AwaitingSkeletonContext';
import { ServerBridgeProvider, useServerBridge, type ServerBridgeTransport, type AccessTokenProvider } from '../providers/ServerBridge';
import { OrbitalThemeProvider } from '../providers/OrbitalThemeProvider';
import { ThemeScopeContext, registryKeyMode, useTheme, useThemeScope } from '../core';
import { getAllPages } from '../core';
import { PageAccessHost } from '../providers/PageAccessHost';
import { usePageHead } from '../hooks/usePageHead';
import { NavStackProvider, useNavStack, type NavStackApi, type NavPageDecl } from '../core';
import { loadLazyPage, type SchemaLoader } from '@almadar/shell-runtime';
import type { PersistenceAdapter } from '@almadar/core';
import { Skeleton } from '../components/core/molecules/Skeleton';
import { ErrorState } from '../components/core/molecules/ErrorState';
import { useBrowserStore } from '../hooks/circuit/useBrowserStore';
import { programStamp, ProgramKernelPrimer, type ProgramStamp } from '../hooks/circuit/useCircuitKernel';
import { KernelEngineProvider, useKernelEngine } from '../providers/KernelEngineContext';
import { ClientTicksPausedContext } from '../hooks/circuit/useClientTicks';
import { TransitionTapContext, type TransitionTap } from '../hooks/circuit/transitionTap';
import type { KernelLoader } from '../lib/kernel-wire';
import type { KernelCanvas3DFactory, KernelSceneCanvasFactory } from '@almadar/shell-runtime/kernel/wire';
import { RowSetResolverProvider } from '../providers/RowSetResolverContext';
import { createCircuitRowSetResolver } from '../lib/store-row-set-resolver';
import { browserRowSets } from '../lib/browser-row-sets';
import { createLogger } from '@almadar/logger';
import { createProgramKernel, ProgramKernelContext } from '../hooks/circuit/programKernel';
import { fitContentTransform, slotContentRect, type FitTransform } from './fitContent';

// Gap #11 (Almadar_Std_Verification.md): cross-orbital cascade tracing on
// the UI side. Pairs with the server-side `almadar:runtime:cross-orbital`
// channel; logs `SchemaRunner:mount` so the runtime-verify console capture
// can reconstruct which traits the runtime path believes belong on the
// active page. Slot-write attribution (which trait rendered what) is now
// `hooks/circuit/useSlotFlush.ts`'s job — the client role's own composition
// owns the dispatch that produces those writes.
const xOrbitalLog = createLogger('almadar:runtime:cross-orbital');
const navLog = createLogger('almadar:runtime:navigation');

// A page that is still opening paints the same skeleton a loading list does, not a spinner.
function PageOpening(): React.ReactElement {
  return (
    <Box className="p-6" data-testid="page-opening">
      <Skeleton variant="list" rows={6} />
    </Box>
  );
}

/**
 * Exposes the mounted NavStackProvider's api to OrbPreview through a ref —
 * OrbPreview sits OUTSIDE the provider but its effect handlers
 * (crumb-carrying navigate, navigate-back) need the api.
 */
function NavStackRefBridge({ apiRef }: { apiRef: React.MutableRefObject<NavStackApi | null> }) {
  const api = useNavStack();
  useEffect(() => {
    apiRef.current = api;
    return () => {
      apiRef.current = null;
    };
  }, [api, apiRef]);
  return null;
}

/**
 * Mounts the client-role trait state machine for the active page's trait
 * bindings and provides the render-time `EntityBindingContext`.
 *
 * The old dual round-trip (local dispatch here, THEN a separate
 * `bridge.sendEvent` + manual `applyServerEffects`/`commitServerEntity`/
 * `applyServerStates` continuation) is gone: `useTraitStateMachine`'s
 * kernel posts a dispatch's server leg and folds the response
 * (`postServerLeg`/`applyOrbitalEventResponse`, `@almadar/runtime`) BEFORE
 * its own `sendEvent`/mount-time dispatch resolves — this component only
 * decides WHICH transport (or none) the kernel dispatches through.
 */
function TraitInitializer({ pageName, routePath, crumb, routeParams, mountKey, orbitals, metadata, messages, stamp, onNavigate, onNavigateBack, onLocalFallback, localFallbackTimeoutMs, browserStore, hasBridge, onMountSettled, children }: {
  /** The page the kernel answers the circuit of; absent: the initial page. */
  pageName?: string;
  /** The concrete path the page is opened at: `$MOUNT.route` and the declared ancestors derive from it. */
  routePath?: string;
  /** The crumb of the navigate that opened `routePath`, passed through to the kernel's `$MOUNT`. */
  crumb?: string;
  /** Route params from a parameterized page path — merged into every INIT payload. */
  routeParams?: Record<string, string>;
  /** The mounted page's identity — keys the once-per-mount INIT guard. */
  mountKey?: string;
  /** The resolved schema's full orbital set — `useCircuitKernel`'s one input. */
  orbitals: readonly OrbitalDefinition[];
  /** The program's `_metadata`: a compiled client program's operator sites and dispatch facts ride it into the kernel. */
  metadata?: SchemaMetadata;
  /** The program's message catalogs by locale: the page paints in the session's bound locale (`locale/set`) from them. */
  messages?: OrbitalSchema['messages'];
  /** The program's type-contract stamp: the kernel refuses to register a program without it. */
  stamp?: ProgramStamp;
  onNavigate?: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void;
  /** navigate-back effect handler: pop the orbital's navigation stack. */
  onNavigateBack?: () => void;
  /**
   * GAP-19: called when the server bridge hasn't connected within
   * `localFallbackTimeoutMs`. INIT itself no longer waits on this — the
   * kernel dispatches every trait's own lifecycle event immediately,
   * bridged or not — this is purely the "tell the caller we're running
   * without a live server" signal.
   */
  onLocalFallback?: () => void;
  localFallbackTimeoutMs?: number;
  /** The browser store for `[persistent: x, browser]` entities. */
  browserStore?: PersistenceAdapter;
  /** Called with the route once its traits have mounted. */
  onMountSettled?: (route: string) => void;
  /**
   * Set of trait names referenced via `@trait.X` by some sibling layout
   * in the resolved schema. When an effect's `traitName` is in this set,
   * the flush updates only the per-trait sidecar and skips the slot write —
   * the layout owns the slot and embeds via TraitFrame.
   */
  /** True when OrbPreview was given a `serverUrl`/`transport` — gates
   *  whether this page dispatches through the bridge's transport. */
  hasBridge: boolean;
  /**
   * Slot subtree — wrapped in `EntityBindingContext.Provider` so the
   * renderer resolves `RenderBindingMarker` prop leaves against this
   * hook's live per-trait binding stores.
   */
  children?: React.ReactNode;
}) {
  const bridge = useServerBridge();
  const uiSlots = useUISlots();

  // GAP-19: lifecycle events are dispatched on mount; the kernel holds them
  // only until `register()` reports the topology (resolved or failed). This
  // timer only tells the caller the bridge never connected.
  useEffect(() => {
    if (!hasBridge) return;
    const timer = setTimeout(() => {
      if (!bridge.connected) onLocalFallback?.();
    }, localFallbackTimeoutMs ?? 5000);
    return () => clearTimeout(timer);
  }, [hasBridge, bridge.connected, onLocalFallback, localFallbackTimeoutMs]);

  const { entityBindingSource, awaitingSkeletonSource, circuit, sessionTheme, sessionLocale, sessionViewer } = useTraitStateMachine(uiSlots, {
    orbitals,
    ...(pageName !== undefined ? { page: pageName } : {}),
    ...(routePath !== undefined ? { routePath } : {}),
    ...(crumb !== undefined ? { crumb } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    ...(stamp !== undefined ? { stamp } : {}),
    ...(onNavigate !== undefined ? { navigate: onNavigate } : {}),
    ...(onNavigateBack !== undefined ? { navigateBack: onNavigateBack } : {}),
    initPayload: routeParams,
    ...(mountKey !== undefined ? { mountKey } : {}),
    ...(hasBridge ? { transport: bridge.transport, carriesCircuitState: bridge.carriesCircuitState, awaitTopology: !bridge.topologyKnown } : {}),
    ...(browserStore !== undefined ? { browserStore } : {}),
    ...(onMountSettled !== undefined ? { onMountSettled } : {}),
  });

  const orbitalsByTrait = useMemo<ReadonlyMap<string, string>>(() => {
    if (circuit.status !== 'ready') return new Map();
    const map = new Map<string, string>();
    for (const name of Object.keys(circuit.page.orbitalByTrait)) map.set(name, circuit.page.orbitalByTrait[name]);
    xOrbitalLog.info('SchemaRunner:mount', { pageName, traitNames: [...map.keys()].join(','), embedded: circuit.page.embedded.join(',') });
    return map;
  }, [circuit, pageName]);

  // The kernel's session theme (`theme/set`) is painted as given: its key carries its mode, so the viewer's mode never flips it.
  const parentScope = useThemeScope();
  const { availableThemes } = useTheme();
  const themeScope = useMemo(
    () => (sessionTheme === undefined ? undefined : { ...parentScope, theme: sessionTheme, mode: registryKeyMode(sessionTheme, availableThemes), override: sessionTheme }),
    [sessionTheme, parentScope, availableThemes],
  );

  // The kernel's session locale (`locale/set`) is painted ahead of the address's locale (G-CROSS-941); either way the
  // page reads its own program's catalogs, never those of an app it runs inside (a review guest).
  const { locale: inheritedLocale, formatLocale: inheritedFormatLocale, currency: inheritedCurrency } = useTranslate();
  const sessionI18n = useMemo(() => {
    if (sessionLocale === undefined && messages === undefined) return undefined;
    const locale = sessionLocale ?? inheritedLocale;
    const catalog = messages?.[locale] ?? {};
    return { locale, direction: localeDirection(locale), messages: catalog, t: createTranslate(catalog, locale), formatLocale: inheritedFormatLocale, currency: inheritedCurrency };
  }, [sessionLocale, inheritedLocale, inheritedFormatLocale, inheritedCurrency, messages]);

  if (circuit.status === 'pending') return <PageOpening />;
  if (circuit.status === 'failed') return <ErrorState data-testid="page-circuit-error" message={circuit.error.message} />;

  const page = (
    <EntityBindingContext.Provider value={entityBindingSource}>
      <AwaitingSkeletonContext.Provider value={awaitingSkeletonSource}>
        <EntitySchemaProvider orbitalsByTrait={orbitalsByTrait}>{children}</EntitySchemaProvider>
      </AwaitingSkeletonContext.Provider>
    </EntityBindingContext.Provider>
  );
  // The viewer the kernel mirrors is `@user` for what the page evaluates in the browser (row-action `when`, G-CROSS-999).
  const viewed = sessionViewer === undefined ? page : <UserProvider user={sessionViewer}>{page}</UserProvider>;
  const localized = sessionI18n === undefined ? viewed : <I18nProvider value={sessionI18n}>{viewed}</I18nProvider>;
  return themeScope === undefined ? localized : <ThemeScopeContext.Provider value={themeScope}>{localized}</ThemeScopeContext.Provider>;
}

/**
 * Scale-to-fit wrapper: measures the rendered content's natural size and
 * uniformly scales it down (never up) so it fits the container without
 * scrollbars. CSS transforms participate in hit-testing, so game canvas
 * pointer input keeps working at any scale. Used by `fit` previews (the
 * hero demo) whose content has a fixed intrinsic size (game canvases).
 * `content` mode fits the rendered component itself — the slot content, laid
 * out at `CONTENT_STAGE_WIDTH` — and centers it (a palette tile, a drag image).
 */
const CONTENT_STAGE_WIDTH = 480;
const NO_ORBITALS: readonly OrbitalDefinition[] = [];

/** True only around the lazy page a preview renders: that page is part of the program its parent already registered. */
const LazyPageOfRegisteredProgram = createContext(false);
/** The app whose browser database a lazily loaded page files its rows in. */
const BrowserStoreApp = createContext<string | undefined>(undefined);

function FitToBox({ children, mode = 'box' }: { children: React.ReactNode; mode?: 'box' | 'content' }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [fitted, setFitted] = useState<FitTransform>({ scale: 1, x: 0, y: 0 });
  const scaleRef = useRef(1);
  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const update = () => {
      const cw = outer.clientWidth;
      const ch = outer.clientHeight;
      if (mode === 'content') {
        const rect = slotContentRect(inner, scaleRef.current);
        if (!rect) return;
        const next = fitContentTransform({ width: cw, height: ch }, rect);
        scaleRef.current = next.scale;
        setFitted(next);
        return;
      }
      const sw = inner.scrollWidth;
      const sh = inner.scrollHeight;
      if (!sw || !sh || !cw || !ch) return;
      setFitted({ scale: Math.min(1, cw / sw, ch / sh), x: 0, y: 0 });
    };
    update();
    const cleanups: Array<() => void> = [];
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(outer);
      ro.observe(inner);
      cleanups.push(() => ro.disconnect());
    }
    // A component that lays out after mount (data arriving, a grid filling in)
    // changes what's rendered without resizing the fixed-width stage.
    if (mode === 'content' && typeof MutationObserver !== 'undefined') {
      let frame = 0;
      const schedule = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(update);
      };
      const mo = new MutationObserver(schedule);
      mo.observe(inner, { childList: true, subtree: true, attributes: true, characterData: true });
      schedule();
      cleanups.push(() => {
        mo.disconnect();
        cancelAnimationFrame(frame);
      });
    }
    return () => cleanups.forEach((c) => c());
  }, [mode]);
  return (
    <div ref={outerRef} className="relative h-full w-full overflow-hidden" data-fit-mode={mode}>
      <div
        ref={innerRef}
        style={{
          transform: `translate(${fitted.x}px, ${fitted.y}px) scale(${fitted.scale})`,
          transformOrigin: 'top left',
          width: mode === 'content' ? CONTENT_STAGE_WIDTH : 'fit-content',
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Resolves schema, mounts trait state machines, and renders the UI.
 * When `serverUrl` is provided, wraps with ServerBridgeProvider and
 * forwards events to the server after local processing.
 */
function SchemaRunner({ schema, serverUrl, transport, getAccessToken, mockData, pageName, routePath, crumb, routeParams, onNavigate, onNavigateBack, onLocalFallback, localFallbackTimeoutMs, themeOverride, frame }: {
  schema: OrbitalSchema;
  /** See OrbPreviewProps.frame. */
  frame: 'contained' | 'page';
  serverUrl?: string;
  transport?: ServerBridgeTransport;
  getAccessToken?: AccessTokenProvider;
  mockData?: EntityData;
  pageName?: string;
  /** The concrete path the page is opened at, forwarded to TraitInitializer. */
  routePath?: string;
  /** The crumb of the navigate that opened `routePath`, forwarded to TraitInitializer. */
  crumb?: string;
  /** Route params extracted from a parameterized page path (`/x/:id`) — merged into INIT payloads. */
  routeParams?: Record<string, string>;
  onNavigate?: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void;
  /** navigate-back effect handler: pop the orbital's navigation stack. */
  onNavigateBack?: () => void;
  /** GAP-19: forwarded to TraitInitializer to surface server-bridge fallback. */
  onLocalFallback?: () => void;
  /** Forwarded to TraitInitializer — see OrbPreviewProps doc. */
  localFallbackTimeoutMs?: number;
  /** See OrbPreviewProps.themeOverride. */
  themeOverride?: string;
}) {
  // Gap #13: trait-name → owning-orbital-name map. Built from
  // `schema.orbitals[].traits[]` so `useTraitStateMachine` can construct
  // the qualified `UI:Orbital.Trait.EVENT` bus key at both subscribe and
  // emit sites — same scope shape the compiled codegen produces.
  const stamp = useMemo(() => programStamp(schema), [schema]);

  // V2 Phase 6: EntityStore is gone. Standalone-preview (no serverUrl) with
  // `mockData` no longer hydrates a shared store; mock data now flows through
  // the event bus the same way a real server response does — i.e. traits
  // that `fetch` during INIT need a mock bridge to surface the data as
  // `@payload.data` on the success emit. See Almadar_Entity_V2_Plan.md §13
  // for the deferred standalone-preview mock-data wiring.
  void mockData;

  const activeOrbitalTheme = useMemo(() => resolvePreviewTheme(schema, pageName), [schema, pageName]);
  const { locale } = useTranslate();
  // A host that runs the whole program keeps its browser-stored entities; this view opens none and resolves none.
  const hostKeepsBrowserRows = transport?.hostsBrowserStore === true;
  const storeApp = useContext(BrowserStoreApp);
  const browserStore = useBrowserStore(storeApp ?? schema.name ?? 'app', hostKeepsBrowserRows ? NO_ORBITALS : schema.orbitals, locale, storeApp !== undefined && schema.name !== undefined && schema.name !== storeApp ? schema.name : undefined);

  const bridge = useServerBridge();
  const kernelEngine = useKernelEngine();
  // The route whose traits have mounted: what prerender waits on before it reads the page.
  const [mountedRoute, setMountedRoute] = useState<string | undefined>(undefined);
  const browserRows = useMemo(
    () => (!hostKeepsBrowserRows && browserStore.status === 'ready' && kernelEngine !== null
      ? browserRowSets(kernelEngine, { name: schema.name ?? 'app', orbitals: schema.orbitals, ...programStamp(schema) }, browserStore.store)
      : undefined),
    [hostKeepsBrowserRows, browserStore, kernelEngine, schema.name, schema.orbitals],
  );
  useEffect(() => () => browserRows?.dispose(), [browserRows]);
  const rowSets = useMemo(() => {
    const inlineEntities = schema.orbitals.flatMap(orbitalInlineEntities);
    const remote = bridge.transport.resolveRows?.bind(bridge.transport);
    return createCircuitRowSetResolver({
      ...(browserRows !== undefined
        ? { browser: { resolve: browserRows.resolve, entityTypes: new Set(inlineEntities.filter(storesRowsInBrowser).map((e) => e.name)) } }
        : {}),
      ...(remote !== undefined ? { remote } : {}),
    });
  }, [browserRows, schema.orbitals, bridge.transport]);

  const circuit = (
    <VerificationProvider enabled>
              <TraitInitializer
          pageName={pageName}
          {...(routePath !== undefined ? { routePath } : {})}
          {...(crumb !== undefined ? { crumb } : {})}
          routeParams={routeParams}
          mountKey={pageName}
          orbitals={schema.orbitals}
          {...(schema._metadata !== undefined ? { metadata: schema._metadata } : {})}
          {...(schema.messages !== undefined ? { messages: schema.messages } : {})}
          stamp={stamp}
          hasBridge={Boolean(serverUrl || transport)}
          onNavigate={onNavigate}
          onNavigateBack={onNavigateBack}
          onLocalFallback={onLocalFallback}
          localFallbackTimeoutMs={localFallbackTimeoutMs}
          {...(browserStore.status === 'ready' ? { browserStore: browserStore.store } : {})}
          onMountSettled={setMountedRoute}
        >
        {/* Sizing model:
            - `h-full` resolves to 100% of the parent's `style.height`. When
              consumers pass an explicit pixel height (e.g. canvas L2's
              transition card frame), this gives the chain a real number,
              which `UISlotRenderer`'s `min-h-full` then uses so the
              contained-portal modal/drawer (`absolute inset-0`) fills the
              card. With only `min-h-full` here, the percentage on the
              child resolved against an unspecified parent height per CSS
              spec — collapsing to 0 — and modals painted as tiny rects.
            - `min-h-full` keeps the "grow past frame" behavior when the
              parent's height is `auto` (consumers like docs MDX that pass
              `height="auto"`). With auto parent, `h-full` is also auto so
              both clauses fall through and content drives the height.
            - `overflow-auto` keeps tall layouts scrollable within the
              frame instead of overflowing past it when the parent has an
              explicit pixel height. The outer OrbPreview Box already has
              `overflow-auto`; this is defense-in-depth.
            The HUD docks via `absolute bottom-0` inside UISlotRenderer's
            own `relative min-h-full` container, so empty layouts still
            anchor the bar at the bottom of the viewport. */}
        <OrbitalThemeProvider theme={activeOrbitalTheme} override={themeOverride}>
          <Box className={`h-full min-h-full overflow-auto ${frame === 'page' ? '' : 'p-4'}`} {...(mountedRoute !== undefined ? { 'data-orb-mounted': mountedRoute } : {})}>
            <UISlotRenderer includeHud hudMode={frame === 'page' ? 'fixed' : 'inline'} includeFloating pageKey={pageName} />
          </Box>
        </OrbitalThemeProvider>
        </TraitInitializer>
    </VerificationProvider>
  );

  const inner = rowSets === undefined ? circuit : <RowSetResolverProvider resolver={rowSets}>{circuit}</RowSetResolverProvider>;

  if (browserStore.status === 'opening') return <PageOpening />;
  if (browserStore.status === 'failed') {
    return <ErrorState data-testid="browser-store-error" message={browserStore.error.message} />;
  }

  return inner;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface OrbPreviewProps {
  /**
   * The orbital schema. Accepts a JSON string or an `OrbitalSchema` object
   * from `@almadar/core` (the validated `.orb` program type).
   */
  schema: string | OrbitalSchema;
  /**
   * Mock entity rows keyed by entity name. The `EntityData` type from
   * `@almadar/core` is `Record<string, EntityRow[]>` where each row is a
   * `{ id?: string } & Record<string, FieldValue>`.
   */
  mockData?: EntityData;
  /** Preview container height. Default: '400px'. */
  height?: string;
  /**
   * What the preview's slots lay out against. `contained` (default): the host's box, so overlays stay inside it.
   * `page`: the preview is the host page (a served app), so overlays take the page's fixed layout and the dock pushes
   * the body.
   */
  frame?: 'contained' | 'page';
  /** CSS class for the outer container. */
  className?: string;
  /** Server URL for dual execution (e.g. "/api/orbitals"). When set, events are forwarded to the server. */
  serverUrl?: string;
  /**
   * Custom transport for in-process execution. Mutually exclusive with
   * `serverUrl`. Used by an in-process host to invoke
   * `OrbitalServerRuntime.processOrbitalEvent` directly without HTTP.
   */
  transport?: ServerBridgeTransport;
  /** Bearer token for `serverUrl` requests (see `ServerBridgeProviderProps.getAccessToken`). */
  getAccessToken?: AccessTokenProvider;
  /**
   * Loads the initialised `@almadar/kernel`. Given, the preview runs its circuits on the kernel engine and installs the
   * render evaluator from it (`KernelEngineProvider`); keep the function's identity stable across renders. Absent, the
   * preview runs under whatever engine the host's own `KernelEngineProvider` selects.
   */
  kernelLoader?: KernelLoader;
  /** With `kernelLoader`: makes the 3D view a `canvas` mode:"3d" draws on (`(canvas) => Canvas3D.create(canvas)`). */
  canvas3d?: KernelCanvas3DFactory;
  /** With `kernelLoader`: makes the scene canvas the learning and 2D canvases draw on (`(canvas) => SceneCanvas.create(canvas)`). */
  sceneCanvas?: KernelSceneCanvasFactory;
  /**
   * How long (ms) to wait for the server bridge to connect before assuming
   * it's unreachable and falling back to local-only execution. Default
   * 5000 (unchanged unless you pass this). Widen it for a caller whose
   * schema is large enough that the server's first `register()` genuinely
   * takes longer than 5s (e.g. a 53-orbital organism measured ~14.5s in
   * production) — see `TraitInitializer`'s `localFallbackTimeoutMs` doc.
   */
  localFallbackTimeoutMs?: number;
  /**
   * Initial page path to render (e.g. `/deals`). Resolves against the
   * schema's `pages[]` to seed `currentPage` so the right orbital's traits
   * mount on first render. Without this the playground falls back to the
   * schema's first page binding (gap #13 Phase 5). runtime-verify uses this
   * to walk DealCreate, NoteCompose, etc. on their owning pages.
   */
  initialPagePath?: string;
  /**
   * What the host's auth provider has resolved the viewer to be. An
   * `access: authenticated` page mounts only on `authenticated`; any other
   * resolved value sends the viewer to the app's `signIn` route. Omitted → the
   * host offers no sign-in (`unavailable`).
   */
  authority?: ViewerAuthority;
  /**
   * Sandbox mode, for previews embedded in a host app (e.g. the studio
   * canvas): the event bus stays context-local, navigation stays in memory
   * (the host URL/history are never touched), in-app links are always
   * intercepted, and external links open a new tab. Default false
   * (standalone previews own the global bridge and sync `?page=`).
   */
  isolated?: boolean;
  /**
   * Scale the rendered content down (never up) so it fits the container
   * without scrollbars. For fixed-intrinsic-size content (game canvases);
   * leave off for flow layouts, which should keep their internal scroll.
   * `'content'`: fit the rendered component itself (not the page around it)
   * and center it — a thumbnail of one behavior.
   */
  fit?: boolean | 'content';
  /**
   * Called with the page path on every in-preview page switch (link click,
   * navigate effect, `navigatesTo`), for a host that tracks the page in its
   * own router. When set, it replaces the built-in `?page=` URL sync.
   */
  onPageChange?: (path: string, replace?: boolean) => void;
  /** Hears every transition the preview's kernel takes (a split guest's view reports them to its opener). */
  onTransition?: TransitionTap;
  /**
   * A registry theme key (`"<base>-<light|dark>"`) that replaces every
   * orbital's declared theme — a host's explicit theme pick (the playground
   * picker). Omitted → each page renders in its own orbital's theme.
   */
  themeOverride?: string;
  /** Hold the preview's client ticks stopped (a canvas card the person has not played); clearing it resumes them. */
  paused?: boolean;
  /**
   * Loads the behavior behind a `lazyPages` entry (`uses lazy`) when its page
   * is opened. Without it, opening a lazy page shows a load error.
   */
  lazyLoader?: SchemaLoader;
  /** Where `schema` was loaded from — a lazy page's `orbRef` resolves against it. */
  schemaPath?: string;
  /**
   * Called with a path that matches none of this schema's pages — a lazily
   * loaded behavior hands links back to the schema that imported it.
   */
  onUnmatchedNavigate?: (path: string) => void;
  /**
   * The host's own sign-in (`HOST_SIGN_IN_ROUTE`, `/login`): navigating there —
   * including an `access: authenticated` page sending its viewer to
   * `signIn: "/login"` — calls this with the return path instead of routing to a
   * page. Omitted → the host offers no sign-in and nothing happens.
   */
  onSignIn?: (returnTo?: string) => void;
  /**
   * The host's session sign-out, run when the circuit asks `(auth/sign-out)`
   * (a `host-ask` client effect). Omitted → the host offers no sign-out and the ask is refused by name.
   */
  onSignOut?: () => void;
  /**
   * The host's own sign-in, run when the circuit asks `(auth/sign-in { method … })` (a `host-ask` client effect whose
   * answer returns to the asking trait). Omitted → the host offers no sign-in and the ask fails `unavailable`.
   */
  onSignInAsk?: (request: HostSignInRequest) => Promise<HostSignInAnswer>;
  /** Answers `auth/consent` in place of the popup the web host opens: the shell's own authorize window. */
  onConsentAsk?: (request: HostConsentRequest) => Promise<HostConsentAnswer>;
}

type LazyLoad =
  | { status: 'loading' }
  | { status: 'ready'; schema: OrbitalSchema }
  | { status: 'error'; error: string };

type RouteHit<P> =
  | { kind: 'page'; entry: P; params: Record<string, string> }
  | { kind: 'lazy'; page: LazyPage; params: Record<string, string> };

/** Same keys with the same string values. */
function samePath(a: string, b: string): boolean {
  const decode = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  return decode(a) === decode(b);
}

function sameRecord(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * The theme a preview page's orbital declares: the orbital owning `pageName`
 * (falling back to the app theme), or the first orbital's before a page is
 * picked. Mirrors the compiled scoping where each orbital's pages resolve
 * against its own theme. A host's `themeOverride` is applied on top by
 * `OrbitalThemeProvider`.
 */
export function resolvePreviewTheme(
  schema: OrbitalSchema,
  pageName: string | undefined,
): ThemeRef | undefined {
  if (!schema.orbitals?.length) return schema.theme;
  if (pageName) {
    for (const orb of schema.orbitals) {
      for (const pageRef of orb.pages ?? []) {
        const name = typeof pageRef === 'object' && pageRef !== null && 'name' in pageRef ? pageRef.name : undefined;
        if (name === pageName) return orb.theme ?? schema.theme;
      }
    }
  }
  return schema.orbitals[0]?.theme ?? schema.theme;
}

/**
 * Renders a live preview of an Orbital schema.
 *
 * Uses static imports for all runtime components to ensure providers
 * and hooks share the same module instances (no context duplication).
 *
 * @example
 * ```tsx
 * <OrbPreview schema={orbJsonString} height="300px" />
 * <OrbPreview schema={schema} serverUrl="/api/orbitals" />
 * ```
 */

/** Installs the host's session sign-out, which a `host-ask` for `auth/sign-out` runs (`answerHostAsk`). */
function SignOutHost({ onSignOut }: { onSignOut: () => void }): null {
  useEffect(() => registerHostSignOut(onSignOut), [onSignOut]);
  return null;
}

/** Installs the host's sign-in, which a `host-ask` for `auth/sign-in` runs (`answerHostAsk`). */
function SignInHost({ onSignInAsk }: { onSignInAsk: (request: HostSignInRequest) => Promise<HostSignInAnswer> }): null {
  useEffect(() => registerHostSignIn(onSignInAsk), [onSignInAsk]);
  return null;
}

/** Installs the host's consent window, which a `host-ask` for `auth/consent` runs (`answerHostAsk`). */
function ConsentHost({ onConsentAsk }: { onConsentAsk: (request: HostConsentRequest) => Promise<HostConsentAnswer> }): null {
  useEffect(() => registerHostConsent(onConsentAsk), [onConsentAsk]);
  return null;
}

export function OrbPreview({
  schema,
  mockData,
  height = '400px',
  frame = 'contained',
  className,
  serverUrl,
  transport,
  getAccessToken,
  kernelLoader,
  canvas3d,
  sceneCanvas,
  initialPagePath,
  isolated = false,
  fit = false,
  onPageChange,
  onTransition,
  authority = 'unavailable',
  localFallbackTimeoutMs,
  themeOverride,
  paused = false,
  lazyLoader,
  schemaPath,
  onUnmatchedNavigate,
  onSignIn,
  onSignOut,
  onSignInAsk,
  onConsentAsk,
}: OrbPreviewProps): React.ReactElement {
  if (serverUrl && transport) {
    throw new Error('OrbPreview accepts serverUrl OR transport, not both');
  }
  const { t, locale } = useTranslate();
  // GAP-19: track when the server bridge falls back to local execution.
  // The 5s timeout in TraitInitializer fires onLocalFallback if the bridge
  // never connected. We surface a persistent banner below — the retired
  // UI:NOTIFY bus emit was a duplicate of the same message (NotifyListener,
  // its only subscriber, is gone; the toast slot is the one feedback
  // surface now, and this state is durable, not a one-shot toast).
  const [localFallback, setLocalFallback] = useState(false);
  const inHostRouter = useInRouterContext();
  const [hostHrefBase, setHostHrefBase] = useState('/');
  const handleLocalFallback = useCallback(() => {
    if (localFallback) return;
    setLocalFallback(true);
  }, [localFallback]);
  // Parse the schema string or object: string | OrbitalSchema  →  { schema: OrbitalSchema, mockData: EntityData }
  type ParsedResult =
    | { ok: true; schema: OrbitalSchema; mockData: EntityData }
    | { ok: false; error: string };

  const isLazyPageOfRegisteredProgram = useContext(LazyPageOfRegisteredProgram);
  const inheritedStoreApp = useContext(BrowserStoreApp);
  const parseResult = useMemo<ParsedResult>(() => {
    let parsed: OrbitalSchema;
    if (typeof schema === 'string') {
      try {
        parsed = JSON.parse(schema) as OrbitalSchema;
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    } else {
      parsed = schema;
    }

    return { ok: true, schema: parsed, mockData: mockData ?? {} };
  }, [schema, mockData]);

  const parsedSchema = parseResult.ok ? parseResult.schema : null;
  // Arbitrary-value classes exist only in the schema; the host compiles them.
  useArbitraryClassStyles(parsedSchema);
  const effectiveMockData: EntityData = parseResult.ok ? parseResult.mockData : {};

  // Discover pages from schema for effect-driven navigation
  const pages = useMemo(() => {
    if (!parsedSchema) return [];
    try {
      return getAllPages(parsedSchema);
    } catch {
      return [];
    }
  }, [parsedSchema]);

  const lazyPages = useMemo<LazyPage[]>(() => parsedSchema?.lazyPages ?? [], [parsedSchema]);
  // A program with lazy pages runs them in its own one kernel (EXEC-LOAD-2); a lazy page runs in its program's.
  const inheritedProgramKernel = useContext(ProgramKernelContext);
  const ownProgramKernel = useMemo(() => (lazyPages.length > 0 ? createProgramKernel() : null), [lazyPages]);
  const programKernel = isLazyPageOfRegisteredProgram ? inheritedProgramKernel : ownProgramKernel;

  // One ranking over the schema's own pages and its lazy pages: a static
  // route outranks a `:param` sibling whichever side declares it.
  const matchRoute = useCallback((path: string): RouteHit<(typeof pages)[number]> | null => {
    const candidates = [
      ...pages.map((entry) => ({ kind: 'page' as const, entry, path: entry.page.path })),
      ...lazyPages.map((page) => ({ kind: 'lazy' as const, page, path: page.path })),
    ];
    const hit = matchPathAmong(candidates, path, (c) => c.path);
    if (!hit) return null;
    return hit.candidate.kind === 'page'
      ? { kind: 'page', entry: hit.candidate.entry, params: hit.params }
      : { kind: 'lazy', page: hit.candidate.page, params: hit.params };
  }, [pages, lazyPages]);

  // Seed from `initialPagePath` (gap #13 / runtime-verify per-trait
  // navigation): resolve the path against the schema's pages to get the
  // page NAME (the keying useResolvedSchema expects). Falls back to
  // undefined → SchemaRunner picks the schema's first page.
  const initialRoute = useMemo(
    () => (initialPagePath ? matchRoute(initialPagePath) : null),
    [matchRoute, initialPagePath],
  );
  const notFoundEntry = useMemo(() => (parsedSchema ? notFoundPage(parsedSchema) : null), [parsedSchema]);
  const initialPageMatch = useMemo(() => {
    // Pattern-aware: a concrete `/threads/abc` URL must land on the declared
    // `/threads/:id` page, with the route params extracted for INIT — and a
    // static sibling outranks the `:param` route whatever the declaration order.
    if (initialRoute === null && initialPagePath && notFoundEntry?.page.name) {
      return { name: notFoundEntry.page.name, params: {} };
    }
    if (initialRoute?.kind !== 'page' || !initialRoute.entry.page.name) return undefined;
    return { name: initialRoute.entry.page.name, params: initialRoute.params };
  }, [initialRoute, initialPagePath, notFoundEntry]);
  const [lazyRoute, setLazyRoute] = useState<{ page: LazyPage; path: string } | null>(
    initialRoute?.kind === 'lazy' && initialPagePath ? { page: initialRoute.page, path: initialPagePath } : null,
  );
  const [lazyLoad, setLazyLoad] = useState<LazyLoad>({ status: 'loading' });
  // The page on screen stays until the next lazy page's program has loaded: the lazy page last shown, or (null) the
  // schema's own pages once they have rendered.
  const [shownLazy, setShownLazy] = useState<{ page: LazyPage; path: string; schema: OrbitalSchema } | null>(null);
  const eagerShownRef = useRef(false);
  useEffect(() => {
    if (lazyRoute === null) setShownLazy(null);
  }, [lazyRoute]);
  // The pointer reaching or pressing a link to a lazy page asks for that page's program ahead of the click (owner 2026-11-16).
  const prefetchedRef = useRef(new Set<string>());
  const prefetchLinkedLazy = useCallback((event: React.PointerEvent) => {
    if (!lazyLoader || !(event.target instanceof Element)) return;
    const href = event.target.closest('a[href]')?.getAttribute('href');
    if (!href?.startsWith('/')) return;
    const hit = matchRoute(href.split(/[?#]/)[0] ?? href);
    if (hit?.kind !== 'lazy' || prefetchedRef.current.has(hit.page.orbRef)) return;
    prefetchedRef.current.add(hit.page.orbRef);
    void loadLazyPage(lazyLoader, hit.page, schemaPath);
  }, [lazyLoader, matchRoute, schemaPath]);
  useEffect(() => {
    if (!lazyRoute) return;
    if (!lazyLoader) {
      setLazyLoad({ status: 'error', error: `No loader for lazy page ${lazyRoute.page.path} (${lazyRoute.page.orbRef})` });
      return;
    }
    let cancelled = false;
    setLazyLoad({ status: 'loading' });
    const route = lazyRoute;
    void loadLazyPage(lazyLoader, route.page, schemaPath).then((result) => {
      if (cancelled) return;
      setLazyLoad(result.success ? { status: 'ready', schema: result.data } : { status: 'error', error: result.error });
      if (result.success) setShownLazy({ page: route.page, path: route.path, schema: result.data });
    });
    return () => {
      cancelled = true;
    };
  }, [lazyRoute?.page, lazyLoader, schemaPath]);
  const initialPageName = initialPageMatch?.name;
  const [currentPage, setCurrentPage] = useState<string | undefined>(initialPageName);
  const [routeParams, setRouteParams] = useState<Record<string, string>>(initialPageMatch?.params ?? {});

  // When the parent passes a different initialPagePath later (e.g. the host
  // syncs `?page=` on browser back/forward / popstate), follow it — INCLUDING
  // when it clears to undefined (a back to a URL without `?page`), which must
  // reset to the schema's first page. Keying on `initialPagePath` (not
  // `currentPage`) means an in-preview nav click — which sets `currentPage`
  // before its synthetic popstate round-trips the prop — does NOT trigger this
  // effect, so there's no revert race. Previously the `initialPageName &&`
  // guard skipped the undefined case, leaving the prior page rendered stale
  // (or empty) after back/forward.
  const prevInitialPagePathRef = useRef(initialPagePath);
  const replacedPathRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevInitialPagePathRef.current !== initialPagePath) {
      prevInitialPagePathRef.current = initialPagePath;
      // The host's echo of a replace navigation (EXEC-ENDPOINT-7): the address already changed in place, the page stays as it is.
      const replaced = replacedPathRef.current;
      replacedPathRef.current = null;
      if (replaced !== null && initialPagePath !== undefined && samePath(replaced, initialPagePath)) return;
      // The host echoes the path of a page this preview just opened: keep the same state so nothing re-mounts.
      const nextParams = initialPageMatch?.params ?? {};
      const nextLazy = initialRoute?.kind === 'lazy' && initialPagePath ? { page: initialRoute.page, path: initialPagePath } : null;
      setCurrentPage(initialPageName);
      setRouteParams((prev) => (sameRecord(prev, nextParams) ? prev : nextParams));
      setLazyRoute((prev) => (prev?.page === nextLazy?.page && prev?.path === nextLazy?.path ? prev : nextLazy));
    }
  }, [initialPagePath, initialPageName, initialPageMatch, initialRoute]);

  // Resolved path of the page actually on screen (currentPage is a page
  // NAME, not a path — DashboardLayout's sidebar highlighting needs the
  // PATH). Falls back to the first declared page when currentPage hasn't
  // been set yet (initial mount, no initialPagePath), mirroring
  // SchemaRunner's own first-page default so the highlight matches what
  // actually renders instead of staying blank. Fed to
  // `CurrentPagePathProvider` below — `DashboardLayout` prefers this over
  // `useLocation().pathname`, which never changes here because in-preview
  // nav is intercepted client-side and never touches the MemoryRouter.
  const currentPagePath = useMemo(() => {
    const activePageName = currentPage ?? pages[0]?.page.name;
    const resolved = pages.find((p) => p.page.name === activePageName)?.page.path;
    return resolved ?? initialPagePath;
  }, [pages, currentPage, initialPagePath]);

  // Nav-stack host wiring (runtime-path mirror of the compiled App.tsx's
  // NavStackRouterBridge): page manifest + the CONCRETE current path
  // (route params substituted into the pattern) drive NavStackProvider.
  const navPages = useMemo<NavPageDecl[]>(
    () =>
      pages
        .filter((p) => typeof p.page.path === 'string' && p.page.path.length > 0)
        .map((p) => ({ path: p.page.path as string, name: p.page.name, orbital: p.orbitalName, label: p.page.label })),
    [pages],
  );
  const concreteCurrentPath = useMemo(() => {
    const [pattern = '/', declared = ''] = (currentPagePath ?? '/').split('?');
    const concrete = pattern.replace(/:([A-Za-z0-9_]+)/g, (whole, key: string) => routeParams[key] ?? whole);
    const query = declared.split('&').filter(Boolean).map((name) => `${encodeURIComponent(name)}=${encodeURIComponent(routeParams[name] ?? '')}`).join('&');
    return query ? `${concrete}?${query}` : concrete;
  }, [currentPagePath, routeParams]);
  const navStackRef = useRef<NavStackApi | null>(null);
  const [crumbedNavigate, setCrumbedNavigate] = useState<{ path: string; crumb: string } | null>(null);
  const openedCrumb = crumbedNavigate !== null && crumbedNavigate.path === concreteCurrentPath ? crumbedNavigate.crumb : undefined;

  // Navigate handler: when a ['navigate', '/path'] effect fires OR a
  // sidebar `<Link>` click is intercepted, find the matching page and
  // switch to it. Also pushes `?page=/path` into the host URL so a
  // page refresh lands on the same orbital page (the playground reads
  // `?page=...` on mount as `initialPagePath`). MemoryRouter doesn't
  // sync to the URL on its own — we drive that explicitly here.
  // A sandboxed preview navigates in memory only — the host page's URL and
  // history belong to the host.
  const announcePage = useCallback((path: string, replace?: boolean) => {
    replacedPathRef.current = replace === true ? path : null;
    if (onPageChange) {
      onPageChange(path, replace);
    } else if (!isolated && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('page', path);
      if (replace === true) {
        window.history.replaceState({}, '', url.toString());
        return;
      }
      window.history.pushState({}, '', url.toString());
      // Notify the host's popstate listener (main.tsx App) so its
      // `initialPagePath` state reflects the new URL. Without this,
      // OrbPreview's "sync from initialPageName" useEffect would see
      // a stale initialPageName and force currentPage back to the
      // mount-time page right after the user-driven swap.
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [isolated, onPageChange]);

  const handleNavigate = useCallback((path: string, navState?: Record<string, string>) => {
    // Pattern-aware page matching: `/threads/abc` matches the declared
    // `/threads/:id` (exact paths still match — matchPath handles both).
    // Route params merge into the target page's INIT payload downstream.
    // A static route outranks a `:param` sibling whatever the declaration order.
    //
    // `navState` is the navigate effect's second argument — `(navigate path
    // { k: v } { crumb })`. It used to be dropped at this signature, so the
    // runtime path delivered ONLY keys that happened to also be route params
    // while the compiled path merged the whole object (codegen emits
    // `initPayload: useLocation().state`, merged as
    // `{...routeParams, ...initPayload}` — orbital-shell-typescript
    // backend/pages.rs + codegen/effect/client.rs). Explicit state wins over
    // the pattern match, same precedence as the compiled merge.
    if (isHostSignInRoute(path)) {
      onSignIn?.(navState?.returnTo);
      return;
    }
    if (isAbsoluteHref(path)) {
      window.open(path, isolated && /^https?:/i.test(path) ? '_blank' : '_self', 'noopener');
      return;
    }
    const route = matchRoute(path);
    if (!route) {
      if (notFoundEntry?.page.name) {
        setLazyRoute(null);
        setRouteParams({});
        setCurrentPage(notFoundEntry.page.name);
        announcePage(path);
        return;
      }
      onUnmatchedNavigate?.(path);
      return;
    }
    if (route.kind === 'lazy') {
      setLazyRoute({ page: route.page, path });
      announcePage(path);
      return;
    }
    setLazyRoute(null);
    const match: { page: { name?: string; path?: string } } = route.entry;
    const params: Record<string, string> = { ...route.params, ...(navState ?? {}) };
    navLog.debug('handleNavigate', () => ({
      path,
      matched: match?.page.name ?? null,
      params,
      navState: navState ? JSON.stringify(navState) : undefined,
      availablePaths: pages.map((p) => p.page.path),
    }));
    if (match.page.name) {
      setRouteParams(params);
      setCurrentPage(match.page.name);
      announcePage(path);
    }
  }, [pages, matchRoute, notFoundEntry, announcePage, onUnmatchedNavigate, onSignIn, isolated]);

  const activePage = useMemo(() => {
    const activePageName = currentPage ?? pages[0]?.page.name;
    return pages.find((p) => p.page.name === activePageName)?.page;
  }, [pages, currentPage]);
  const handleAccessDenied = useCallback(
    (signIn: string, returnTo: string) => handleNavigate(signIn, { returnTo }),
    [handleNavigate],
  );
  const site = parsedSchema?.site;
  const locales = parsedSchema?.locales;
  // The head a build stamped on the page (routes.json's): applied as written, never recomputed here.
  const stampedHead = activePage?.head;
  const alternates = stampedHead?.alternates;
  const declaresHead =
    activePage !== undefined &&
    (activePage.head !== undefined ||
      activePage.title !== undefined ||
      activePage.description !== undefined ||
      activePage.access !== undefined ||
      activePage.indexing !== undefined);
  usePageHead(
    !isolated && !lazyRoute && declaresHead
      ? {
          title: stampedHead?.title ?? activePage.title,
          description: stampedHead?.description ?? activePage.description,
          access: activePage.access,
          indexing: activePage.indexing,
          origin: site?.origin,
          siteName: site?.name,
          path: concreteCurrentPath,
          ...(stampedHead?.image !== undefined ? { image: stampedHead.image } : {}),
          ...(alternates !== undefined && alternates.length > 0 ? { alternates, defaultLocale: locales?.[0] } : {}),
        }
      : null,
  );

  // Effect-facing navigate: stages the nav-stack crumb (when the navigate
  // effect carried one) before the page switch; the provider's sync consumes
  // it on arrival. Anchor clicks / navigatesTo keep plain handleNavigate.
  const handleNavigateEffect = useCallback(
    (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => {
      if (replace === true) {
        const target = path.startsWith('?') ? `${concreteCurrentPath.split('?')[0]}${path === '?' ? '' : path}` : path;
        announcePage(target, true);
        return;
      }
      navStackRef.current?.beginNavigate(path, crumb);
      setCrumbedNavigate(crumb !== undefined && crumb !== '' ? { path, crumb } : null);
      handleNavigate(path, params);
    },
    [handleNavigate, announcePage, concreteCurrentPath],
  );

  // navigate-back effect: pop the current orbital's stack.
  const handleNavigateBack = useCallback(() => {
    navStackRef.current?.back();
  }, []);

  if (!parseResult.ok) {
    return (
      <Box className={className} style={{ height }}>
        <Typography as="pre" color="error" variant="small" className="font-mono whitespace-pre-wrap break-all m-0 p-4">
          Parse error: {parseResult.error}
        </Typography>
      </Box>
    );
  }

  // Intercept <a> clicks inside the preview to route through handleNavigate
  // instead of causing real browser navigation. A sandbox intercepts every
  // in-app link, even with one page, so a raw `<a href>` can never navigate the host.
  const containerRef = useRef<HTMLDivElement>(null);
  useInAppLinkInterceptor(containerRef, { enabled: pages.length > 1 || isolated, isolated, hostHrefBase, onPath: handleNavigate });

  // One registration per program, above the lazy switch: the server runs the lazy behaviors as part of it.
  const routeLocale = useMemo(
    () => routeLocaleValue(lazyRoute?.path ?? concreteCurrentPath, parsedSchema ?? undefined, locale),
    [lazyRoute?.path, concreteCurrentPath, parsedSchema, locale],
  );
  const withBridge = (node: React.ReactElement): React.ReactElement => {
    const bridged = (serverUrl || transport) && !isLazyPageOfRegisteredProgram ? (
      <ServerBridgeProvider schema={parseResult.schema} serverUrl={serverUrl} transport={transport} getAccessToken={getAccessToken}>
        {node}
      </ServerBridgeProvider>
    ) : node;
    const engined = kernelLoader !== undefined ? (
      <KernelEngineProvider loader={kernelLoader} canvas3d={canvas3d} sceneCanvas={sceneCanvas}>{bridged}</KernelEngineProvider>
    ) : bridged;
    const ticked = <ClientTicksPausedContext.Provider value={paused}>{engined}</ClientTicksPausedContext.Provider>;
    const tapped = onTransition === undefined ? ticked : <TransitionTapContext.Provider value={onTransition}>{ticked}</TransitionTapContext.Provider>;
    const formatted = <FormatLocale value={parsedSchema?.formatLocale} currency={parsedSchema?.currency}>{tapped}</FormatLocale>;
    const localized = routeLocale === undefined ? formatted : <I18nProvider value={routeLocale}>{formatted}</I18nProvider>;
    // A preview nested inside this one is its own program unless it is marked as this program's lazy page.
    return (
      <ProgramKernelContext.Provider value={programKernel}>
        <LazyPageOfRegisteredProgram.Provider value={false}>{localized}</LazyPageOfRegisteredProgram.Provider>
      </ProgramKernelContext.Provider>
    );
  };

  if (lazyRoute && (lazyLoad.status === 'error' || shownLazy !== null || !eagerShownRef.current)) {
    return withBridge(
      <Box ref={containerRef} className={`overflow-auto ${className ?? ''}`} style={{ height }} onPointerOver={prefetchLinkedLazy} onPointerDown={prefetchLinkedLazy}>
        {lazyLoad.status === 'error' && <ErrorState data-testid="lazy-page-error" message={lazyLoad.error} />}
        {lazyLoad.status !== 'error' && shownLazy === null && <PageOpening />}
        {!isLazyPageOfRegisteredProgram && parsedSchema !== null && <ProgramKernelPrimer schema={parsedSchema} />}
        {lazyLoad.status !== 'error' && shownLazy !== null && (
          <BrowserStoreApp.Provider value={inheritedStoreApp ?? parsedSchema?.name ?? 'app'}>
          <LazyPageOfRegisteredProgram.Provider value={true}>
          <OrbPreview
            key={shownLazy.page.orbRef}
            schema={shownLazy.schema}
            height="100%"
            frame={frame}
            className="border-0"
            serverUrl={serverUrl}
            transport={transport}
            getAccessToken={getAccessToken}
            initialPagePath={shownLazy.path}
            authority={authority}
            isolated={isolated}
            fit={fit}
            onPageChange={announcePage}
            themeOverride={themeOverride}
            lazyLoader={lazyLoader}
            onUnmatchedNavigate={handleNavigate}
            {...(localFallbackTimeoutMs !== undefined ? { localFallbackTimeoutMs } : {})}
            {...(onSignIn !== undefined ? { onSignIn } : {})}
            {...(onSignOut !== undefined ? { onSignOut } : {})}
            {...(onSignInAsk !== undefined ? { onSignInAsk } : {})}
            {...(onConsentAsk !== undefined ? { onConsentAsk } : {})}
          />
          </LazyPageOfRegisteredProgram.Provider>
          </BrowserStoreApp.Provider>
        )}
      </Box>
    );
  }

  eagerShownRef.current = true;
  return withBridge(
    <Box
      ref={containerRef}
      className={`${fit ? 'overflow-hidden' : 'overflow-auto'} ${frame === 'page' ? '' : 'border border-[var(--color-border)] rounded-[var(--radius-md)]'} ${className ?? ''}`}
      style={{ height }}
      onPointerOver={prefetchLinkedLazy}
      onPointerDown={prefetchLinkedLazy}
    >
      {/* GAP-19: visible banner when the preview server bridge fell back to local execution.
          The 5s timeout in TraitInitializer fires this when serverUrl was set but the
          ServerBridge never connected. Without this, the user couldn't tell why state
          wasn't persisting to the server. */}
      {localFallback && (
        <Box className="px-3 py-2 bg-[var(--color-warning)] bg-opacity-10 border-b border-[var(--color-warning)] flex items-center gap-2">
          <Typography variant="caption" className="text-[var(--color-warning-foreground)] flex-1">
            {t('orbPreview.serverUnreachable')}
          </Typography>
        </Box>
      )}
      {inHostRouter ? <HostHrefBaseProbe onBase={setHostHrefBase} /> : null}
      <CurrentPagePathProvider value={currentPagePath}>
        <NavStackProvider
          pages={navPages}
          currentPath={concreteCurrentPath}
          navigate={handleNavigate}
          storageKey={`almadar:navstack:${parseResult.schema.name ?? 'preview'}`}
        >
        <NavStackRefBridge apiRef={navStackRef} />
        <OrbitalProvider initialData={effectiveMockData} skipTheme verification isolated={isolated}>
          {onSignOut !== undefined && <SignOutHost onSignOut={onSignOut} />}
          {onSignInAsk !== undefined && <SignInHost onSignInAsk={onSignInAsk} />}
          {onConsentAsk !== undefined && <ConsentHost onConsentAsk={onConsentAsk} />}
          <UISlotProvider>
            <PageAccessHost
              access={activePage?.access}
              authority={authority}
              signIn={parseResult.schema.site?.signIn}
              path={concreteCurrentPath}
              onDenied={handleAccessDenied}
            >
              {fit ? (
                <FitToBox mode={fit === 'content' ? 'content' : 'box'}>
                  <SchemaRunner
                    schema={parseResult.schema}
                    frame={frame}
                    serverUrl={serverUrl}
                    transport={transport}
                    getAccessToken={getAccessToken}
                    mockData={effectiveMockData}
                    pageName={currentPage}
                    routePath={concreteCurrentPath}
                    {...(openedCrumb !== undefined ? { crumb: openedCrumb } : {})}
                    routeParams={routeParams}
                    onNavigate={handleNavigateEffect}
                    onNavigateBack={handleNavigateBack}
                    onLocalFallback={handleLocalFallback}
                    localFallbackTimeoutMs={localFallbackTimeoutMs}
                    themeOverride={themeOverride}
                  />
                </FitToBox>
              ) : (
                <SchemaRunner
                  schema={parseResult.schema}
                  frame={frame}
                  serverUrl={serverUrl}
                  transport={transport}
                  getAccessToken={getAccessToken}
                  mockData={effectiveMockData}
                  pageName={currentPage}
                  routePath={concreteCurrentPath}
                  {...(openedCrumb !== undefined ? { crumb: openedCrumb } : {})}
                  routeParams={routeParams}
                  onNavigate={handleNavigateEffect}
                  onNavigateBack={handleNavigateBack}
                  onLocalFallback={handleLocalFallback}
                  localFallbackTimeoutMs={localFallbackTimeoutMs}
                  themeOverride={themeOverride}
                />
              )}
            </PageAccessHost>
          </UISlotProvider>
        </OrbitalProvider>
        </NavStackProvider>
      </CurrentPagePathProvider>
    </Box>
  );
}

OrbPreview.displayName = 'OrbPreview';
