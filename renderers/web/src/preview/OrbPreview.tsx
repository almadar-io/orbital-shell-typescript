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
import React, { createContext, useContext, useEffect, useMemo, useCallback, useRef, useState, useSyncExternalStore } from 'react';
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
import type { OrbitalSchema, EntityData, OrbitalDefinition, ViewerAuthority, SchemaMetadata, EventPayload, ClassString, JsonValue } from '@almadar/core';
import { readValidatedProgramValue } from '@almadar/core';
import type { HopBatch, LazyAnswer, PageSurface } from '@almadar/core/kernel-wire';
import { readDefsJson } from '@almadar/shell-runtime/kernel/blobs';
import type { KernelClient, Opened, PageOut } from '../lib/kernel-client';
import { usePortNavigation } from '../hooks/usePortNavigation';
import { localeDirection } from '@almadar/core';
import { useTraitStateMachine } from '../hooks/useTraitStateMachine';
import { EmbeddedPreviewContext } from '../hooks/circuit/useSlotFlush';
import { EntitySchemaProvider } from '../providers/EntitySchemaContext';
import { UserProvider } from '../providers/UserContext';
import { EntityBindingContext } from '../providers/EntityBindingContext';
import { AwaitingSkeletonContext } from '../providers/AwaitingSkeletonContext';
import { PageMountContext } from '../providers/PageMountContext';
import { ServerBridgeProvider, useServerBridge, type ServerBridgeTransport, type AccessTokenProvider } from '../providers/ServerBridge';
import { OrbitalThemeProvider } from '../providers/OrbitalThemeProvider';
import { ThemeScopeContext, registryKeyMode, useTheme, useThemeScope } from '../core';
import { usePageHead } from '../hooks/usePageHead';
import { NavStackProvider } from '../core';
import type { SchemaLoader } from '@almadar/shell-runtime';
import type { PersistenceAdapter } from '@almadar/core';
import { Skeleton } from '../components/core/molecules/Skeleton';
import { ErrorState } from '../components/core/molecules/ErrorState';
import { useBrowserStore } from '../hooks/circuit/useBrowserStore';
import { programStamp, type ProgramStamp } from '../hooks/circuit/useCircuitKernel';
import { KernelEngineProvider, useKernelEngine } from '../providers/KernelEngineContext';
import { ClientTicksPausedContext } from '../hooks/circuit/useClientTicks';
import { TransitionTapContext, type TransitionTap } from '../hooks/circuit/transitionTap';
import type { KernelLoader } from '../lib/kernel-wire';
import type { KernelCanvas3DFactory, KernelSceneCanvasFactory } from '@almadar/shell-runtime/kernel/wire';
import { RowSetResolverProvider } from '../providers/RowSetResolverContext';
import { createCircuitRowSetResolver } from '../lib/store-row-set-resolver';
import { browserRowSets } from '../lib/browser-row-sets';
import { readEach, refusedUnread } from '../lib/kernel-port';
import { createLogger } from '@almadar/logger';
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

const NO_PAGES: readonly PageSurface[] = [];

// A page that is still opening paints the same skeleton a loading list does, not a spinner.
function PageOpening(): React.ReactElement {
  return (
    <Box className="p-6" data-testid="page-opening">
      <Skeleton variant="list" rows={6} />
    </Box>
  );
}


type Catalogs = NonNullable<OrbitalSchema['messages']>;

function joinCatalogs(held: Catalogs, added: Catalogs): Catalogs {
  const joined: Catalogs = { ...held };
  for (const [locale, texts] of Object.entries(added)) joined[locale] = { ...joined[locale], ...texts };
  return joined;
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
function TraitInitializer({ pageName, locales, pageLocale, routePath, routeParams, opened, onClient, onPages, readLazy, orbitals, programName, metadata, messages, stamp, onNavigate, onNavigateBack, onLocalFallback, browserStore, hasBridge, onMountSettled, onTraced, themeOverride, children }: {
  /** The page the kernel answers the circuit of; absent: the initial page. */
  pageName?: string;
  /** The locales of a program running inside another app: it reads in the one its own path names, not its host's. */
  locales?: readonly string[];
  /** The locale the kernel says the open page's address is in. */
  pageLocale?: string;
  /** The concrete path the page is opened at: `$MOUNT.route` and the declared ancestors derive from it. */
  routePath?: string;
  /** The params the kernel opened the page with: its seeds' payload. */
  routeParams?: EventPayload;
  /** The navigation that opened the page: its mount is what the page paints. */
  opened?: Opened;
  /** Hears the kernel client of each page (the host posts navigation through it). */
  onClient?: (client: KernelClient) => void;
  onTraced?: (batch: HopBatch) => void;
  /** Hears the app's route pages once the kernel is open. */
  onPages?: (pages: readonly PageSurface[]) => void;
  /** Reads a lazy page's program files when the kernel asks for them. */
  readLazy?: (files: readonly string[]) => Promise<LazyAnswer[]>;
  /** The resolved schema's full orbital set — `useCircuitKernel`'s one input. */
  orbitals: readonly OrbitalDefinition[];
  /** The program's declared name: the device store is keyed by it. */
  programName?: string;
  /** The program's `_metadata`: a compiled client program's operator sites and dispatch facts ride it into the kernel. */
  metadata?: SchemaMetadata;
  /** The program's message catalogs by locale: the page paints in the session's bound locale (`locale/set`) from them. */
  messages?: OrbitalSchema['messages'];
  /** The program's type-contract stamp: the kernel refuses to register a program without it. */
  stamp?: ProgramStamp;
  onNavigate?: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void;
  /** navigate-back effect handler: pop the orbital's navigation stack. */
  onNavigateBack?: () => void;
  /** `true` once the server's register answered that the bridge did not connect. */
  onLocalFallback?: (fallback: boolean) => void;
  /** The browser store for `[persistent: x, browser]` entities. */
  browserStore?: PersistenceAdapter;
  /** Called with the route once its traits have mounted. */
  onMountSettled?: (route: string) => void;
  /** See OrbPreviewProps.themeOverride. */
  themeOverride?: string;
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

  useEffect(() => {
    if (hasBridge) onLocalFallback?.(bridge.topologyKnown && !bridge.connected);
  }, [hasBridge, bridge.topologyKnown, bridge.connected, onLocalFallback]);

  const { entityBindingSource, awaitingSkeletonSource, circuit: answered, sessionTheme, sessionLocale, sessionViewer, pages, pageMount, pageOpening } = useTraitStateMachine(uiSlots, {
    orbitals,
    ...(programName !== undefined ? { programName } : {}),
    ...(pageName !== undefined ? { page: pageName } : {}),
    ...(routePath !== undefined ? { routePath } : {}),
    ...(opened !== undefined ? { opened } : {}),
    ...(onClient !== undefined ? { onClient } : {}),
    ...(readLazy !== undefined ? { readLazy } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    ...(stamp !== undefined ? { stamp } : {}),
    ...(onNavigate !== undefined ? { navigate: onNavigate } : {}),
    ...(onNavigateBack !== undefined ? { navigateBack: onNavigateBack } : {}),
    ...(routeParams !== undefined ? { initPayload: routeParams } : {}),
    ...(hasBridge ? { transport: bridge.transport, register: bridge.register, ...(bridge.registered !== undefined ? { registered: bridge.registered } : {}), awaitTopology: !bridge.topologyKnown } : {}),
    ...(browserStore !== undefined ? { browserStore } : {}),
    ...(onMountSettled !== undefined ? { onMountSettled } : {}),
    ...(onTraced !== undefined ? { onTraced } : {}),
  });

  // Between two pages the kernel's answer is pending: the page on screen stays until the next one is known, so what both
  // show (a shared menu) is never taken down.
  const shown = useRef<{ orbitals: readonly OrbitalDefinition[]; circuit: typeof answered } | undefined>(undefined);
  if (answered.status === 'ready') shown.current = { orbitals, circuit: answered };
  const circuit = answered.status === 'pending' && shown.current?.orbitals === orbitals ? shown.current.circuit : answered;

  useEffect(() => {
    if (pages !== undefined) onPages?.(pages);
  }, [pages, onPages]);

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
  const inherited = useTranslate();
  const sessionI18n = useMemo(() => {
    if (sessionLocale === undefined && messages === undefined && locales === undefined) return undefined;
    const addressed = locales === undefined ? undefined : pageLocale;
    const locale = sessionLocale ?? addressed ?? inherited.locale;
    if (sessionLocale === undefined && messages === undefined) return { ...inherited, locale, direction: localeDirection(locale) };
    const catalog = messages?.[locale] ?? {};
    return { locale, direction: localeDirection(locale), messages: catalog, t: createTranslate(catalog, locale), formatLocale: inherited.formatLocale, currency: inherited.currency };
  }, [sessionLocale, inherited, messages, locales, pageLocale]);

  useSyncExternalStore(awaitingSkeletonSource.subscribe, awaitingSkeletonSource.getVersion, awaitingSkeletonSource.getVersion);
  // Paint only: an opening page whose content is still empty and has no predicted skeleton of its own. What lies over
  // the page (a floating button, a notice) or beside it is not its content.
  const undrawn = pageOpening && awaitingSkeletonSource.forSlot('main') === undefined && !uiSlots.slots.main;

  if (circuit.status === 'failed') return <ErrorState data-testid="page-circuit-error" message={circuit.error.message} />;
  if (circuit.status === 'pending' || pages === undefined) return <PageOpening />;

  const page = (
    <EntityBindingContext.Provider value={entityBindingSource}>
      <AwaitingSkeletonContext.Provider value={awaitingSkeletonSource}>
        <PageMountContext.Provider value={pageMount}>
          <EntitySchemaProvider orbitalsByTrait={orbitalsByTrait}>
            <OrbitalThemeProvider theme={circuit.theme} override={themeOverride}>{undrawn ? <PageOpening /> : null}{children}</OrbitalThemeProvider>
          </EntitySchemaProvider>
        </PageMountContext.Provider>
      </AwaitingSkeletonContext.Provider>
    </EntityBindingContext.Provider>
  );
  // The signed-in viewer the kernel mirrors is `@user` for what the page evaluates in the browser (row-action `when`,
  // G-CROSS-999); with none bound an embedding app's own provider stays in effect.
  const viewed = sessionViewer?.signedIn ? <UserProvider user={sessionViewer.user}>{page}</UserProvider> : page;
  // The app's root provider sets the document's direction from the address; a program inside another app, or a session
  // locale the person picked, sets its own box's (G-BEHAVIORS-386).
  const directed = sessionI18n === undefined || (locales === undefined && sessionLocale === undefined) ? viewed : <Box className="contents" dir={sessionI18n.direction} lang={sessionI18n.locale}>{viewed}</Box>;
  const localized = sessionI18n === undefined ? directed : <I18nProvider value={sessionI18n}>{directed}</I18nProvider>;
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

/** True only around the lazy page a preview renders: that page is part of the program its parent already registered. */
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
function SchemaRunner({ schema, messages, isolated, serverUrl, transport, getAccessToken, pageName, pageLocale, routePath, routeParams, opened, onClient, onPages, readLazy, onNavigate, onNavigateBack, onLocalFallback, themeOverride, frame, onTraced }: {
  schema: OrbitalSchema;
  /** See OrbPreviewProps.frame. */
  frame: 'contained' | 'page';
  /** See OrbPreviewProps.isolated. */
  isolated: boolean;
  serverUrl?: string;
  transport?: ServerBridgeTransport;
  getAccessToken?: AccessTokenProvider;
  pageName?: string;
  /** The open page's locale, forwarded to TraitInitializer. */
  pageLocale?: string;
  /** The concrete path the page is opened at, forwarded to TraitInitializer. */
  routePath?: string;
  /** The params the kernel opened the page with, forwarded to TraitInitializer. */
  routeParams?: EventPayload;
  /** The navigation that opened the page, forwarded to TraitInitializer. */
  opened?: Opened;
  onClient?: (client: KernelClient) => void;
  onTraced?: (batch: HopBatch) => void;
  onPages?: (pages: readonly PageSurface[]) => void;
  /** The program's texts with those of every page file read so far. */
  messages?: Catalogs;
  readLazy?: (file: string) => Promise<LazyAnswer>;
  onNavigate?: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void;
  /** navigate-back effect handler: pop the orbital's navigation stack. */
  onNavigateBack?: () => void;
  /** GAP-19: forwarded to TraitInitializer to surface server-bridge fallback. */
  onLocalFallback?: (fallback: boolean) => void;
  /** See OrbPreviewProps.themeOverride. */
  themeOverride?: string;
}) {
  const stamp = useMemo(() => programStamp(schema), [schema]);
  const { locale } = useTranslate();
  // A host that runs the whole program keeps its browser-stored entities; this view opens none and resolves none.
  const hostKeepsBrowserRows = transport?.hostsBrowserStore === true;
  const storeApp = useContext(BrowserStoreApp);
  const storeSchema = useMemo<OrbitalSchema>(() => (hostKeepsBrowserRows ? { ...schema, orbitals: [], lazyPages: [] } : schema), [hostKeepsBrowserRows, schema]);
  const browserStore = useBrowserStore(storeApp ?? schema.name ?? 'app', storeSchema, locale);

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
  // The rows a page's program starts with are in its stores before the page asks for them.
  const readPart = useMemo(() => (readLazy === undefined ? undefined : async (files: readonly string[]): Promise<LazyAnswer[]> => {
    if (browserStore.status === 'none' || browserStore.status === 'opening') return readEach(files, readLazy);
    if (browserStore.status === 'failed') {
      return readEach(files, async (file) => {
        const storesRows = schema.lazyPages?.some((page) => page.orbRef === file && page.browserStores !== undefined) === true;
        return storesRows ? { kind: 'unreadable', message: browserStore.error.message } : readLazy(file);
      });
    }
    const answers = await readEach(files, readLazy);
    const read: Array<{ file: string; programText: string }> = [];
    // One store at a time: two programs can seed the same entity.
    for (const [at, answer] of answers.entries()) {
      if (answer.kind !== 'read') continue;
      try {
        await browserStore.seed(readDefsJson<OrbitalSchema>(answer.text));
        read.push({ file: files[at], programText: answer.text });
      } catch (error) {
        answers[at] = { kind: 'unreadable', message: error instanceof Error ? error.message : String(error) };
      }
    }
    return refusedUnread(files, answers, (await browserRows?.loadLazyFiles(read)) ?? []);
  }), [readLazy, browserStore, browserRows, schema.lazyPages]);
  const rowSets = useMemo(() => {
    const remote = bridge.transport.resolveRows?.bind(bridge.transport);
    return createCircuitRowSetResolver({
      ...(browserRows !== undefined && browserStore.status === 'ready'
        ? { browser: { resolve: browserRows.resolve, entityTypes: browserStore.entityTypes } }
        : {}),
      ...(remote !== undefined ? { remote } : {}),
    });
  }, [browserRows, browserStore, bridge.transport]);

  const circuit = (
    <VerificationProvider>
              <TraitInitializer
          pageName={pageName}
          {...(isolated && schema.locales !== undefined ? { locales: schema.locales } : {})}
          {...(pageLocale !== undefined ? { pageLocale } : {})}
          {...(routePath !== undefined ? { routePath } : {})}
          {...(routeParams !== undefined ? { routeParams } : {})}
          {...(opened !== undefined ? { opened } : {})}
          {...(onClient !== undefined ? { onClient } : {})}
          {...(onTraced !== undefined ? { onTraced } : {})}
          {...(onPages !== undefined ? { onPages } : {})}
          {...(readPart !== undefined ? { readLazy: readPart } : {})}
          orbitals={schema.orbitals}
          {...(schema.name !== undefined ? { programName: schema.name } : {})}
          {...(schema._metadata !== undefined ? { metadata: schema._metadata } : {})}
          {...(messages !== undefined ? { messages } : {})}
          stamp={stamp}
          hasBridge={Boolean(serverUrl || transport)}
          onNavigate={onNavigate}
          onNavigateBack={onNavigateBack}
          onLocalFallback={onLocalFallback}
          {...(browserStore.status === 'ready' ? { browserStore: browserStore.store } : {})}
          onMountSettled={setMountedRoute}
          {...(themeOverride !== undefined ? { themeOverride } : {})}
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
        <Box className={`h-full min-h-full overflow-auto ${frame === 'page' ? '' : 'p-4'}`} {...(mountedRoute !== undefined ? { 'data-orb-mounted': mountedRoute } : {})}>
          {/* Slots are keyed by the page: none is drawn before the kernel opens one, so the first page builds them once. */}
          {pageName !== undefined && <UISlotRenderer includeHud hudMode={frame === 'page' ? 'fixed' : 'inline'} includeFloating pageKey={pageName} />}
        </Box>
        </TraitInitializer>
    </VerificationProvider>
  );

  const inner = rowSets === undefined ? circuit : <RowSetResolverProvider resolver={rowSets}>{circuit}</RowSetResolverProvider>;

  if (browserStore.status === 'opening') return <PageOpening />;
  if (browserStore.status === 'failed' && browserStore.needed) {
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
  className?: ClassString;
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
   * The auth provider's id of the signed-in user. A change while `authenticated` is told to the kernel as a sign-out
   * and a sign-in, so nothing of the last user's stays.
   */
  viewerId?: string;
  /**
   * The settled viewer changed: the host starts this preview afresh (remounts it) at `path`, the first page when none.
   * Omitted → the preview remounts itself there, on a new kernel.
   */
  onViewerChanged?: (path?: string) => void;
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
  /** Hears each batch of hops the preview's kernel traced. */
  onTraced?: (batch: HopBatch) => void;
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
   * `signIn: "/login"` — calls this with the return path and the sign-in
   * screen's own path instead of routing to a page. Omitted → the host offers
   * no sign-in and nothing happens.
   */
  onSignIn?: (returnTo: string | undefined, path: string) => void;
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

/** `OrbPreviewRouted` for a host that hears no viewer change: the preview remounts itself, so nothing of the last viewer's stays. */
function OrbPreviewStarted(props: OrbPreviewProps): React.ReactElement {
  const { onViewerChanged, initialPagePath, ...rest } = props;
  const [start, setStart] = useState<{ run: number; hostPath?: string; path?: string }>({ run: 0 });
  const restart = useCallback(
    (path?: string) => setStart((last) => ({ run: last.run + 1, ...(initialPagePath !== undefined ? { hostPath: initialPagePath } : {}), ...(path !== undefined ? { path } : {}) })),
    [initialPagePath],
  );
  // The host's address wins again once it moves.
  const path = start.run > 0 && start.hostPath === initialPagePath ? start.path : initialPagePath;
  return <OrbPreviewRouted key={start.run} {...rest} {...(path !== undefined ? { initialPagePath: path } : {})} onViewerChanged={onViewerChanged ?? restart} />;
}

function OrbPreviewRouted({
  schema,
  mockData,
  height = '400px',
  frame = 'contained',
  className,
  serverUrl,
  transport,
  getAccessToken,
  initialPagePath,
  isolated = false,
  fit = false,
  onPageChange,
  onTransition,
  onTraced,
  authority = 'unavailable',
  viewerId,
  onViewerChanged,
  themeOverride,
  paused = false,
  lazyLoader,
  schemaPath,
  onUnmatchedNavigate,
  onSignIn,
  onSignOut,
  onSignInAsk,
  onConsentAsk,
}: OrbPreviewProps & Required<Pick<OrbPreviewProps, 'onViewerChanged'>>): React.ReactElement {
  if (serverUrl && transport) {
    throw new Error('OrbPreview accepts serverUrl OR transport, not both');
  }
  const { t, locale } = useTranslate();
  const [localFallback, setLocalFallback] = useState(false);
  const inHostRouter = useInRouterContext();
  const [hostHrefBase, setHostHrefBase] = useState('/');
  // Parse the schema string or object: string | OrbitalSchema  →  { schema: OrbitalSchema, mockData: EntityData }
  type ParsedResult =
    | { ok: true; schema: OrbitalSchema; mockData: EntityData }
    | { ok: false; error: string };

  const parseResult = useMemo<ParsedResult>(() => {
    let parsed: OrbitalSchema;
    if (typeof schema === 'string') {
      try {
        const value: JsonValue = JSON.parse(schema);
        parsed = readValidatedProgramValue(value);
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    } else {
      parsed = schema;
    }

    return { ok: true, schema: parsed, mockData: mockData ?? {} };
  }, [schema, mockData]);

  // The route pages the kernel holds: never read from the raw schema.
  const [pagesFor, setPagesFor] = useState<{ schema: OrbitalSchema; pages: readonly PageSurface[] } | null>(null);
  const holdPages = useCallback((pages: readonly PageSurface[]) => {
    setPagesFor((held) => (held?.pages === pages || !parseResult.ok ? held : { schema: parseResult.schema, pages }));
  }, [parseResult]);

  const parsedSchema = parseResult.ok ? parseResult.schema : null;
  // Arbitrary-value classes exist only in the schema; the host compiles them.
  useArbitraryClassStyles(parsedSchema);
  const effectiveMockData: EntityData = parseResult.ok ? parseResult.mockData : {};

  const pages = useMemo(
    () => (pagesFor !== null && pagesFor.schema === parsedSchema ? pagesFor.pages : NO_PAGES),
    [pagesFor, parsedSchema],
  );

  // The host's address follows the step the kernel answered; a sandboxed preview keeps the host page's own history.
  const announcing = useRef(false);
  const announce = useCallback((page: PageOut) => {
    if (page.history === 'keep') return;
    if (onPageChange) {
      onPageChange(page.path, page.history === 'replace' ? true : undefined);
      return;
    }
    if (isolated || typeof window === 'undefined') return;
    if (page.history === 'back') {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('page', page.path);
    if (page.history === 'replace') window.history.replaceState({}, '', url.toString());
    else window.history.pushState({}, '', url.toString());
    announcing.current = true;
    window.dispatchEvent(new PopStateEvent('popstate'));
    announcing.current = false;
  }, [isolated, onPageChange]);
  // Back and forward move the address this preview writes; its own popstate above is not one of them.
  const readAddress = useCallback(
    () => (announcing.current ? undefined : new URL(window.location.href).searchParams.get('page') ?? undefined),
    [],
  );
  const embedded = useMemo(() => (isolated ? { signOut: onSignOut } : null), [isolated, onSignOut]);
  const ownsAddress = onPageChange === undefined && !isolated && typeof window !== 'undefined';

  // The page the kernel opened (EXEC-ENDPOINT-3), with the navigation whose mount the page paints.
  const nav = usePortNavigation({
    program: parsedSchema,
    ...(initialPagePath !== undefined ? { path: initialPagePath } : {}),
    credential: authority === 'pending' ? 'restoring' : authority === 'authenticated' ? 'held' : 'absent',
    ...(viewerId !== undefined ? { viewerId } : {}),
    onViewerChanged,
    onPage: announce,
    onExternal: (address) => {
      window.open(address, isolated && /^https?:/i.test(address) ? '_blank' : '_self', 'noopener,noreferrer');
    },
    ...(ownsAddress ? { readAddress } : {}),
    ...(onSignIn !== undefined ? { onSignIn } : {}),
    ...(onUnmatchedNavigate !== undefined ? { onUnmatched: onUnmatchedNavigate } : {}),
  });
  const { shown, failure, notice, retry, trail, onClient, navigate, navigateBack: handleNavigateBack, navLabel: postNavLabel, navItems: postNavItems, prefetch } = nav;
  // The pointer reaching or pressing a link names its path to the kernel, which reads a lazy page's program ahead of the click (owner 2026-11-16).
  const prefetchLinked = useCallback((event: React.PointerEvent) => {
    if (lazyLoader === undefined || !(event.target instanceof Element)) return;
    const href = event.target.closest('a[href]')?.getAttribute('href');
    if (href?.startsWith('/')) prefetch(href);
  }, [lazyLoader, prefetch]);

  const handleNavigate = useCallback((path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => {
    navLog.debug('navigate', () => ({ path, params: params ? JSON.stringify(params) : undefined, crumb }));
    navigate(path, params, crumb, replace);
  }, [navigate]);
  const handleLink = useCallback((path: string) => handleNavigate(path), [handleNavigate]);

  // A page's file carries its own texts; its rows are painted here, so they are kept beside the program's.
  const [partTexts, setPartTexts] = useState<{ schema: OrbitalSchema; messages: Catalogs } | null>(null);
  const holdPartTexts = useCallback((texts: OrbitalSchema['messages']) => {
    if (texts === undefined || parsedSchema === null) return;
    setPartTexts((held) => ({ schema: parsedSchema, messages: joinCatalogs(held?.schema === parsedSchema ? held.messages : parsedSchema.messages ?? {}, texts) }));
  }, [parsedSchema]);
  const messages = partTexts !== null && partTexts.schema === parsedSchema ? partTexts.messages : parsedSchema?.messages;

  // A lazy page's program is read when the kernel asks for it, by the file the kernel names (EXEC-LOAD-2).
  const readLazy = useMemo(() => (lazyLoader === undefined ? undefined : async (file: string): Promise<LazyAnswer> => {
    const loaded = await lazyLoader.load(file, schemaPath);
    if (loaded.success) holdPartTexts(loaded.data.schema.messages);
    return loaded.success ? { kind: 'read', text: JSON.stringify(loaded.data.schema), ...(loaded.data.islands === undefined ? {} : { islands: loaded.data.islands }) } : { kind: 'unreadable', message: loaded.error };
  }), [lazyLoader, schemaPath, holdPartTexts]);

  const currentPage = shown?.page.page;
  const routeParams = shown?.page.params;
  const concreteCurrentPath = shown?.page.path ?? initialPagePath ?? '/';
  const activePage = useMemo(() => pages.find((p) => p.name === currentPage), [pages, currentPage]);
  const currentPagePath = activePage?.path ?? concreteCurrentPath;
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
    !isolated && declaresHead
      ? {
          title: stampedHead?.title ?? activePage.title,
          description: stampedHead?.description ?? activePage.description,
          noindex: activePage.noindex,
          origin: site?.origin,
          siteName: site?.name,
          path: concreteCurrentPath,
          ...(stampedHead?.image !== undefined ? { image: stampedHead.image } : {}),
          ...(alternates !== undefined && alternates.length > 0 ? { alternates, defaultLocale: locales?.[0] } : {}),
        }
      : null,
  );

  // Intercept <a> clicks inside the preview to route through the kernel instead of causing real browser navigation. A
  // sandbox intercepts every in-app link, even with one page, so a raw `<a href>` can never navigate the host.
  const containerRef = useRef<HTMLDivElement>(null);
  useInAppLinkInterceptor(containerRef, { enabled: pages.length > 1 || (parsedSchema?.lazyPages?.length ?? 0) > 0 || isolated, isolated, hostHrefBase, onPath: handleLink });

  if (!parseResult.ok) {
    return (
      <Box className={className} style={{ height }}>
        <Typography as="pre" color="error" variant="small" className="font-mono whitespace-pre-wrap break-all m-0 p-4">
          Parse error: {parseResult.error}
        </Typography>
      </Box>
    );
  }

  const runner = (
    <SchemaRunner
      schema={parseResult.schema}
      isolated={isolated}
      frame={frame}
      serverUrl={serverUrl}
      transport={transport}
      getAccessToken={getAccessToken}
      pageName={currentPage}
      {...(shown?.page.locale !== undefined ? { pageLocale: shown.page.locale } : {})}
      routePath={shown?.mountedPath ?? concreteCurrentPath}
      {...(routeParams !== undefined ? { routeParams } : {})}
      {...(shown !== null ? { opened: shown.opened } : {})}
      onClient={onClient}
      {...(onTraced !== undefined ? { onTraced } : {})}
      onPages={holdPages}
      {...(messages !== undefined ? { messages } : {})}
      {...(readLazy !== undefined ? { readLazy } : {})}
      onNavigate={handleNavigate}
      onNavigateBack={handleNavigateBack}
      onLocalFallback={setLocalFallback}
      themeOverride={themeOverride}
    />
  );
  const bridged = serverUrl || transport ? (
    <ServerBridgeProvider schema={parseResult.schema} serverUrl={serverUrl} transport={transport} getAccessToken={getAccessToken}>
      {runner}
    </ServerBridgeProvider>
  ) : runner;
  const ticked = <ClientTicksPausedContext.Provider value={paused}>{bridged}</ClientTicksPausedContext.Provider>;
  const tapped = onTransition === undefined ? ticked : <TransitionTapContext.Provider value={onTransition}>{ticked}</TransitionTapContext.Provider>;

  return (
    <Box
      ref={containerRef}
      className={`${fit ? 'overflow-hidden' : 'overflow-auto'} ${frame === 'page' ? '' : 'border border-[var(--color-border)] rounded-[var(--radius-md)]'} ${className ?? ''}`}
      style={{ height }}
      onPointerOver={prefetchLinked}
      onPointerDown={prefetchLinked}
    >
      {/* GAP-19: visible banner when the preview server bridge fell back to local execution. */}
      {localFallback && (
        <Box className="px-3 py-2 bg-[var(--color-warning)] bg-opacity-10 border-b border-[var(--color-warning)] flex items-center gap-2">
          <Typography variant="caption" className="text-[var(--color-warning-foreground)] flex-1">
            {t('orbPreview.serverUnreachable')}
          </Typography>
        </Box>
      )}
      {shown === null && failure !== undefined ? <ErrorState data-testid="page-open-error" message={failure} /> : null}
      {notice !== undefined ? <UnansweredAlert locale={shown?.page.locale ?? locale} messages={messages} messageKey={notice.messageKey} onRetry={retry} /> : null}
      {inHostRouter ? <HostHrefBaseProbe onBase={setHostHrefBase} /> : null}
      <CurrentPagePathProvider value={currentPagePath}>
        <NavStackProvider trail={trail} navigate={handleLink} back={handleNavigateBack} navLabel={postNavLabel} navItems={postNavItems}>
          <EmbeddedPreviewContext.Provider value={embedded}>
          <OrbitalProvider initialData={effectiveMockData} skipTheme isolated={isolated}>
            {onSignOut !== undefined && !isolated && <SignOutHost onSignOut={onSignOut} />}
            {onSignInAsk !== undefined && <SignInHost onSignInAsk={onSignInAsk} />}
            {onConsentAsk !== undefined && <ConsentHost onConsentAsk={onConsentAsk} />}
            <UISlotProvider>
              <FormatLocale value={parsedSchema?.formatLocale} currency={parsedSchema?.currency}>
                {fit ? <FitToBox mode={fit === 'content' ? 'content' : 'box'}>{tapped}</FitToBox> : tapped}
              </FormatLocale>
            </UISlotProvider>
          </OrbitalProvider>
          </EmbeddedPreviewContext.Provider>
        </NavStackProvider>
      </CurrentPagePathProvider>
    </Box>
  );
}

/** The kernel's notice in the open page's language and direction: it is painted outside the page's own provider. */
function UnansweredAlert({ locale, messages, messageKey, onRetry }: { locale: string; messages: Catalogs | undefined; messageKey: string; onRetry: () => void }): React.ReactElement {
  const inherited = useTranslate();
  const direction = localeDirection(locale);
  const catalog = messages?.[locale] ?? {};
  const t = createTranslate(catalog, locale);
  return (
    <I18nProvider value={{ locale, direction, messages: catalog, t, formatLocale: inherited.formatLocale, currency: inherited.currency }}>
      <Box dir={direction} lang={locale}>
        <ErrorState data-testid="request-unanswered" message={t(messageKey)} onRetry={onRetry} />
      </Box>
    </I18nProvider>
  );
}

function kernelFailed(error: Error): React.ReactElement {
  return <ErrorState data-testid="page-circuit-error" message={error.message} />;
}

/** A program preview: routes resolve in the kernel (EXEC-ENDPOINT-3), so nothing routes before its module has loaded; with no loader, the host's provider holds it back. */
export function OrbPreview(props: OrbPreviewProps): React.ReactElement {
  const { kernelLoader, canvas3d, sceneCanvas } = props;
  return kernelLoader === undefined ? <OrbPreviewStarted {...props} /> : (
    <KernelEngineProvider loader={kernelLoader} canvas3d={canvas3d} sceneCanvas={sceneCanvas} opening={<PageOpening />} failed={kernelFailed}>
      <OrbPreviewStarted {...props} />
    </KernelEngineProvider>
  );
}

OrbPreview.displayName = 'OrbPreview';
