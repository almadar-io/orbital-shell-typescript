/**
 * GuestView — paints the UI of a guest program session (program/open) inside the opener's view.
 * Paint only: a click on a control inside it is routed by the kernel to the opener as its
 * `deliver` event { guest, address, event, payload }.
 *
 * The guest's own traits are the ones an `@trait.X` inside its paint names, so the view holds a scoped
 * UISlotProvider seeded with every paint the guest made: `TraitFrame` resolves against the guest, not the host.
 * Every slot the guest paints renders inside the view (contained, never the host page's), and an in-app link
 * inside it is the guest's navigation, emitted as `navigate`, never the host router's. Each guest paint is scoped to
 * the trait that drew it (its `orbital`, as a page scopes its own), so a click names its painter for the kernel; a page with
 * several roots names them in `roots`, one per child.
 * The guest paints in the theme its program declares (`theme`), never the opener's, unless the opener passes its viewer's pick (`themeOverride`).
 * A guest opened split (`program/open { split: true }`) is handed to the view as its client `program`: the view runs its
 * `[client]` traits in a kernel of its own, as a served app's page does, and posts each server leg to the opener as its
 * declared `leg` event; the opener hands each answer back in `legAnswers`, and the view takes it with `legTaken`. A dispatch the
 * guest's host ran on its own in this viewer's session arrives in `hostDispatches`; the view hands it to its kernel and reports it with `dispatchesTaken`.
 */
import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createLogger } from '@almadar/logger';
import { useInRouterContext } from 'react-router-dom';
import type { EmittedEvent, EventKey, EventPayload, OrbitalSchema, PatternNode, ThemeRef, UISlot } from '@almadar/core';
import { decodeEventResponse, isEventRequest, isEventResponse, type HopBatch, type IslandSpec } from '@almadar/core/kernel-wire';
import { createChannelTransport, type ChannelMessage } from '@almadar/shell-runtime/client/channel-transport';
import { AskedLoader } from '@almadar/shell-runtime';
import { isBlobMarker, readBlob, type BlobMarker } from '@almadar/shell-runtime/kernel/blobs';
import type { TransitionTap } from '../../../hooks/circuit/transitionTap';

type TransitionTrace = Parameters<TransitionTap>[0];
import { Box, TraitScopeProvider, useEventBus } from '../../../core';
import { EntitySchemaProvider } from '../../../providers/EntitySchemaContext';
import { UISlotProvider, useUISlots } from '../../../providers/UISlotContext';
import { UISlotRenderer } from '../organisms/UISlotRenderer';
import { HostHrefBaseProbe, useInAppLinkInterceptor } from '../../../lib/inAppLinks';
import { CurrentPagePathProvider } from '../../../providers/CurrentPagePathContext';
import { OrbitalThemeProvider, useThemeFontPreload } from '../../../providers/OrbitalThemeProvider';
import { kernelRefusalOf } from '../../../lib/kernel-refusal';
import { KernelEngineContext, useKernelEngine } from '../../../providers/KernelEngineContext';
import type { SlotProps } from '../../../providers/UISlotContext';
import { convertFnFormLambdasInProps } from '../../../lib/fn-form-lambda';
import { unwrapPattern } from '../../../hooks/circuit/useSlotFlush';
import { isNotificationSlot, paintsInTraitFrame } from '../../../lib/slot-definitions';

const log = createLogger('almadar:ui:guest-view');

export interface GuestPaintEntry {
  /** Slot the guest trait painted */
  slot: UISlot;
  /** Guest trait that painted `content` */
  trait: string;
  /** The guest orbital declaring `trait`: the scope its controls emit under */
  orbital?: string | null;
  /** Whether the trait is embedded (`@trait.X`) on the guest's page rather than the page root */
  embedded: boolean;
  /** The painted pattern tree */
  content: PatternNode | string | null;
}

/** One answered server leg of a split guest: the events request's answer as the guest's host wrote it, or why it failed. */
export interface GuestLegAnswer {
  /** The leg the view posted, as named in its `leg` event. */
  leg: string;
  /** The `EventResponse` the guest's host answered, as JSON text. */
  response?: string;
  /** Why the leg could not be answered. */
  error?: string;
}

/** One answered lazy page ask of a split guest's view: the page's client program by its file, or why the guest refused it. */
export interface GuestLazyAnswer {
  /** The lazy page's file (its `orbRef`), as named in the view's `lazy` event. */
  file: string;
  /** The page's client program `program/lazy` answered, or the blob the host holds its bytes in (EXEC-DIST-16b). */
  program?: OrbitalSchema | BlobMarker;
  /** The compiled islands of the traits the page carries, installed beside the program. */
  islands?: IslandSpec[];
  /** Why the guest did not answer it. */
  error?: string;
}

/** One thing a split guest's host did on its own for this viewer's session, such as a completion that arrived later: a dispatch it ran or an emit it pushed on its live stream. */
export interface GuestHostDispatch {
  /** `dispatch` is a host-run dispatch (orbitalName, request, response); `push` is a pushed emit (emitted). */
  kind: 'dispatch' | 'push';
  /** The viewer session the dispatch ran in, or the request origin of the push (empty when none). */
  clientId: string;
  /** Who a push is for: the origin viewer or every peer of it. */
  target: 'origin' | 'peers';
  /** The orbital the request named (a dispatch). */
  orbitalName?: string | null;
  /** The `EventRequest` the host ran (a dispatch). */
  request?: EventPayload | null;
  /** The `EventResponse` the host answered (a dispatch). */
  response?: EventPayload | null;
  /** The `EmittedEvent` the host pushed (a push). */
  emitted?: EventPayload | null;
  /** The opener's running number for this dispatch: the view folds each seq once. */
  seq: number;
}

export interface GuestViewProps {
  /** Guest session handle (`program/open` answers it, e.g. "guest-1"). Data for the kernel; never rendered. */
  guest: string;
  /** The guest's page-root trait whose paint is `children`: their controls are scoped to it. Never rendered. */
  source: string;
  /** The guest's page-root traits that painted `children`, in the same order: child N is the paint of `roots[N]`, so its controls are scoped to that trait. Needed when the page has more than one root. Never rendered. */
  roots?: ReadonlyArray<string>;
  /** The opener trait's declared event a click inside this view is delivered as. The kernel emits it, never the renderer. */
  deliver: EventKey;
  /** The opener trait's declared event an in-app link inside this view is emitted as, with { guest, route }. Without it a link inside the guest does nothing. */
  navigate?: EventKey;
  /** The guest's current route (`program/open` and `program/navigate` answer it): the current page path of everything inside, so the guest's navigation shows its own active page and closes its own drawers. */
  route?: string;
  /** Every paint the guest made (`rendered` entries, the latest per trait and slot). An `@trait.X` inside the content resolves to the guest's trait X from these. */
  paints?: ReadonlyArray<GuestPaintEntry>;
  /** The theme the guest program declares (its app `theme`: a registry key or an inline definition). The guest paints inside it, whatever theme the opener's page runs. */
  theme?: ThemeRef;
  /** A theme the opener's viewer picked (a registry key): it replaces the guest's own theme. */
  themeOverride?: string;
  /** The guest's client program as the JSON text `program/open` answered, when it was opened split: the view runs its `[client]` traits itself and paints them. */
  program?: string | BlobMarker;
  /** The opener trait's declared event a split guest's server leg is emitted as, with { guest, leg, orbital, body }: `body` is the events request as JSON text. */
  leg?: EventKey;
  /** The opener trait's declared event emitted with { guest, leg } once the view has taken that leg's answer. */
  legTaken?: EventKey;
  /** The answered legs the opener holds for this view. */
  legAnswers?: ReadonlyArray<GuestLegAnswer>;
  /** The opener trait's declared event a split guest's view asks for one lazy page as, with { guest, file }, when its route first needs it. Without it the view opens no lazy page. */
  lazy?: EventKey;
  /** The opener trait's declared event emitted with { guest, file } once the view has taken that lazy page's answer. */
  lazyTaken?: EventKey;
  /** The answered lazy page asks the opener holds for this view. */
  lazyAnswers?: ReadonlyArray<GuestLazyAnswer>;
  /** The dispatches the split guest's host ran on its own in this viewer's session that the opener holds for this view. */
  hostDispatches?: ReadonlyArray<GuestHostDispatch>;
  /** The opener trait's declared event emitted with { guest, seq } once the view has handed the dispatches up to that seq to its kernel. */
  dispatchesTaken?: EventKey;
  /** The opener trait's declared event a split guest's view reports the transitions its kernel took as, with { guest, moves: [{ trait, event, from, to, fired, arm }] }, one per settled batch. */
  moved?: EventKey;
  /** Event sent with each batch of hops the guest's browser kernel traced: { guest, hops, dropped? }. */
  traced?: EventKey;
  /** The opener trait's declared event a split guest's view emits with { guest, returnTo } when its page sends the viewer to the host's sign-in (an `access: authenticated` page and no signed-in viewer). */
  signIn?: EventKey;
  /** Whether the split guest's viewer session is signed in: its `access: authenticated` pages mount only when it is. */
  signedIn?: boolean;
  /** How many times the opener told a split guest's view to mount its page afresh (its viewer was signed in as another persona): a new value starts the view again. */
  epoch?: number;
  /** The guest's painted content */
  children?: React.ReactNode;
}

function SeedGuestPaints({ paints }: { paints: ReadonlyArray<GuestPaintEntry> }): null {
  const slots = useUISlots();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const seeded = useRef(new Map<string, GuestPaintEntry>());
  useLayoutEffect(() => {
    // A paint the guest no longer holds was cleared (the session drops a slot its trait painted empty): clear it here too.
    const held = new Set(paints.map((paint) => `${paint.slot}\u0000${paint.trait}`));
    for (const [key, gone] of seeded.current) {
      if (!held.has(key) && !isNotificationSlot(gone.slot)) slotsRef.current.clearBySource(gone.slot, gone.trait);
    }
    seeded.current = new Map(paints.map((paint) => [`${paint.slot}\u0000${paint.trait}`, paint]));
    for (const paint of paints) {
      if (paint.content === null) {
        slotsRef.current.clearBySource(paint.slot, paint.trait);
        continue;
      }
      const { bareTraitRef, patternType, props } = unwrapPattern(paint.content);
      const propsValue: SlotProps | string = bareTraitRef !== undefined ? bareTraitRef : { ...(props ?? {}) };
      const pattern = patternType as string;
      const converted = convertFnFormLambdasInProps(propsValue, typeof patternType === 'string' ? patternType : undefined);
      // An embedded trait's inline paint shows only where an `@trait.X` names it; a portal or page-root paint owns its slot.
      if (paintsInTraitFrame(paint.embedded, paint.slot)) {
        slotsRef.current.updateTraitContent(paint.trait, { pattern, props: converted, slot: paint.slot, priority: 0 });
      } else {
        slotsRef.current.render({ target: paint.slot, pattern, props: converted, sourceTrait: paint.trait });
      }
    }
  }, [paints]);
  return null;
}

const OrbPreview = React.lazy(() => import('../../../preview/OrbPreview').then((m) => ({ default: m.OrbPreview })));

const NO_ANSWERS: ReadonlyArray<GuestLegAnswer> = [];
const NO_LAZY_ANSWERS: ReadonlyArray<GuestLazyAnswer> = [];
const NO_DISPATCHES: ReadonlyArray<GuestHostDispatch> = [];

/** The kernel's own check of an emitted event, by way of the response that carries it; undefined when it is not one. */
function emittedEventOf(value: EventPayload | null | undefined): EmittedEvent | undefined {
  if (value == null) return undefined;
  const wrapped = { success: true, transitioned: false, states: {}, emittedEvents: [value] };
  return isEventResponse(wrapped) ? wrapped.emittedEvents[0] : undefined;
}

/** A lazy page's program the opener handed: as it is, or read from the bytes its blob marker carries (EXEC-DIST-16b). */
function programOf(program: OrbitalSchema | BlobMarker): OrbitalSchema {
  if (!isBlobMarker(program)) return program;
  return readBlob<OrbitalSchema>(program);
}

/** The guest's client program text: as it is, or read from the bytes its blob marker carries (EXEC-DIST-16b). */
function programTextOf(program: string | BlobMarker): string {
  return isBlobMarker(program) ? readBlob<string>(program) : program;
}

/** A split guest: its client program runs here, its server legs travel to the opener as `leg` events. */
type GuestMove = { trait: string; event?: string; from: string; to: string; fired: boolean; arm?: number };

function SplitGuest({ guest, epoch, program, leg, legTaken, legAnswers, lazy, lazyTaken, lazyAnswers, hostDispatches, dispatchesTaken, moved, traced, signIn, signedIn, route, themeOverride }: {
  guest: string;
  epoch: number;
  lazy?: EventKey;
  lazyTaken?: EventKey;
  lazyAnswers: ReadonlyArray<GuestLazyAnswer>;
  moved?: EventKey;
  traced?: EventKey;
  signIn?: EventKey;
  signedIn: boolean;
  program: string | BlobMarker;
  leg: EventKey;
  legTaken?: EventKey;
  legAnswers: ReadonlyArray<GuestLegAnswer>;
  hostDispatches: ReadonlyArray<GuestHostDispatch>;
  dispatchesTaken?: EventKey;
  route?: string;
  themeOverride?: string;
}): React.ReactElement {
  const eventBus = useEventBus();
  const bus = useRef(eventBus);
  bus.current = eventBus;
  // The view is keyed by guest, so this is one opened program: a repaint of the stage hands an equal program anew, which must not restart it.
  const [guestProgram] = useState(() => programTextOf(program));
  const lazyLoader = useMemo(
    () => (lazy === undefined ? undefined : new AskedLoader((file) => bus.current.emit(`UI:${lazy}`, { guest, file }))),
    [lazy, guest],
  );
  useEffect(() => {
    if (lazyLoader === undefined) return;
    for (const answer of lazyAnswers) {
      lazyLoader.answer(answer.program === undefined ? { file: answer.file, ...(answer.error === undefined ? {} : { error: answer.error }) } : { ...answer, program: programOf(answer.program) });
      if (lazyTaken !== undefined) bus.current.emit(`UI:${lazyTaken}`, { guest, file: answer.file });
    }
  }, [lazyAnswers, lazyLoader, lazyTaken, guest]);
  const listeners = useRef(new Set<(message: ChannelMessage) => void>());
  const feeds = useRef(new Set<number>());
  const transport = useMemo(() => {
    const hear = (message: ChannelMessage) => listeners.current.forEach((listener) => listener(message));
    return createChannelTransport({
      post(message) {
        if (message.almadarChannel === 'register') {
          queueMicrotask(() => hear({ almadarChannel: 'registered', id: message.id, held: true }));
          return;
        }
        if (message.almadarChannel === 'open-feed') {
          feeds.current.add(message.id);
          queueMicrotask(() => hear({ almadarChannel: 'feed-opened', id: message.id }));
          return;
        }
        if (message.almadarChannel === 'close-feed') {
          feeds.current.delete(message.id);
          return;
        }
        if (message.almadarChannel !== 'send') return;
        bus.current.emit(`UI:${leg}`, { guest, leg: `${guest}:${epoch}:${message.id}`, orbital: message.orbitalName, body: JSON.stringify(message.request) });
      },
      onMessage(listener) {
        listeners.current.add(listener);
        return () => listeners.current.delete(listener);
      },
    }, { refusalOf: kernelRefusalOf });
  }, [guest, epoch, leg]);
  useEffect(() => {
    for (const answer of legAnswers) {
      const prefix = `${guest}:${epoch}:`;
      const id = Number(answer.leg.slice(prefix.length));
      if (!answer.leg.startsWith(prefix) || !Number.isInteger(id)) continue;
      const response = answer.response !== undefined
        ? decodeEventResponse(JSON.parse(answer.response))
        : { success: false, transitioned: false, states: {}, emittedEvents: [], error: answer.error ?? 'The guest did not answer the leg' };
      listeners.current.forEach((listener) => listener({ almadarChannel: 'reply', id, response }));
      if (legTaken !== undefined) bus.current.emit(`UI:${legTaken}`, { guest, leg: answer.leg });
    }
  }, [legAnswers, legTaken, guest, epoch]);
  const foldedSeq = useRef(0);
  useEffect(() => {
    const feedFrame = (data: string) => {
      for (const id of feeds.current) listeners.current.forEach((listener) => listener({ almadarChannel: 'frame', id, data }));
    };
    let highest = foldedSeq.current;
    for (const dispatched of hostDispatches) {
      if (dispatched.seq <= foldedSeq.current) continue;
      highest = Math.max(highest, dispatched.seq);
      if (dispatched.kind === 'push') {
        const emitted = emittedEventOf(dispatched.emitted);
        if (emitted === undefined) {
          log.error('push:malformed', { guest, seq: dispatched.seq });
          continue;
        }
        feedFrame(JSON.stringify({ type: 'bus', event: emitted.event, payload: emitted.payload, source: emitted.source, target: dispatched.target }));
        continue;
      }
      const { orbitalName, request, response } = dispatched;
      if (typeof orbitalName !== 'string' || request == null || response == null || !isEventRequest(request) || !isEventResponse(response)) {
        log.error('dispatch:malformed', { guest, orbital: orbitalName, seq: dispatched.seq });
        continue;
      }
      feedFrame(JSON.stringify({ type: 'dispatch', orbitalName, request, response }));
    }
    if (highest === foldedSeq.current) return;
    foldedSeq.current = highest;
    if (dispatchesTaken !== undefined) bus.current.emit(`UI:${dispatchesTaken}`, { guest, seq: highest });
  }, [hostDispatches, dispatchesTaken, guest]);
  const pendingMoves = useRef<Array<{ input: boolean; move: GuestMove }>>([]);
  const onTransition = useCallback((trace: TransitionTrace) => {
    if (moved === undefined) return;
    pendingMoves.current.push({
      input: trace.openedBy === 'dispatch' || trace.openedBy === 'emit',
      move: { trait: trace.traitName, ...(trace.event !== undefined ? { event: trace.event } : {}), from: trace.from, to: trace.to, fired: trace.firedArm !== undefined, ...(trace.firedArm !== undefined ? { arm: trace.firedArm } : {}) },
    });
    if (pendingMoves.current.length > 1) return;
    queueMicrotask(() => {
      const pending = pendingMoves.current;
      pendingMoves.current = [];
      let start = 0;
      for (let end = 1; end <= pending.length; end += 1) {
        if (end < pending.length && pending[end].input === pending[start].input) continue;
        bus.current.emit(`UI:${moved}`, { guest, moves: pending.slice(start, end).map((entry) => entry.move), input: pending[start].input });
        start = end;
      }
    });
  }, [moved, guest]);
  const onTraced = useCallback((batch: HopBatch) => {
    if (traced === undefined) return;
    bus.current.emit(`UI:${traced}`, { guest, hops: batch.hops, ...(batch.dropped !== undefined ? { dropped: batch.dropped } : {}) });
  }, [traced, guest]);
  const onSignIn = useCallback((returnTo?: string) => {
    if (signIn !== undefined) bus.current.emit(`UI:${signIn}`, { guest, returnTo: returnTo ?? '' });
  }, [signIn, guest]);
  // Every guest runs on its own kernel instance, so the memory a large guest grows is freed once it closes (G-ORBITAL-WASM-009).
  const engine = useKernelEngine();
  const ownEngine = useMemo(() => (engine === null ? null : engine.isolated()), [engine]);
  // Loaded beside the preview chunk, not after it; the circuit awaits the same promise and takes its failure.
  useEffect(() => {
    ownEngine?.loadModule().catch((error: Error) => log.error('engine:load-failed', { guest, error: error.message }));
  }, [ownEngine, guest]);
  return (
    <Box fullWidth fullHeight>
    <KernelEngineContext.Provider value={ownEngine}>
    <Suspense fallback={null}>
      <OrbPreview schema={guestProgram} transport={transport} {...(lazyLoader === undefined ? {} : { lazyLoader })} onTransition={onTransition} onTraced={onTraced} onSignIn={onSignIn} authority={signedIn ? 'authenticated' : 'anonymous'} isolated frame="contained" height="100%" initialPagePath={route} themeOverride={themeOverride} />
    </Suspense>
    </KernelEngineContext.Provider>
    </Box>
  );
}

/**
 * GuestView - Paints a guest program's UI; guest, source and deliver are kernel routing data
 */
export const GuestView: React.FC<GuestViewProps> = ({ guest, source, roots, navigate, route, paints, theme, themeOverride, program, leg, legTaken, legAnswers, lazy, lazyTaken, lazyAnswers, hostDispatches, dispatchesTaken, epoch, moved, traced, signIn, signedIn, children }) => {
  const eventBus = useEventBus();
  const inHostRouter = useInRouterContext();
  const [hostHrefBase, setHostHrefBase] = useState('/');
  const frameRef = useRef<HTMLDivElement>(null);
  useThemeFontPreload(theme, themeOverride);
  const onPath = useCallback((route: string) => {
    if (navigate !== undefined) eventBus.emit(`UI:${navigate}`, { guest, route });
  }, [eventBus, navigate, guest]);
  useInAppLinkInterceptor(frameRef, { enabled: true, isolated: true, hostHrefBase, onPath });
  const orbitalsByTrait = useMemo(
    () => new Map((paints ?? []).flatMap((paint) => (typeof paint.orbital === 'string' ? [[paint.trait, paint.orbital] as const] : []))),
    [paints],
  );
  log.debug('render', { guest, split: program !== undefined && leg !== undefined, paints: (paints ?? []).length });
  if (program !== undefined && leg !== undefined) {
    return (
      <Box data-guest-frame="" fullWidth fullHeight className="relative" style={{ contain: 'layout' }}>
        <SplitGuest key={`${guest}:${epoch ?? 0}`} guest={guest} epoch={epoch ?? 0} program={program} leg={leg} legTaken={legTaken} legAnswers={legAnswers ?? NO_ANSWERS} lazy={lazy} lazyTaken={lazyTaken} lazyAnswers={lazyAnswers ?? NO_LAZY_ANSWERS} hostDispatches={hostDispatches ?? NO_DISPATCHES} dispatchesTaken={dispatchesTaken} moved={moved} traced={traced} signIn={signIn} signedIn={signedIn === true} route={route} themeOverride={themeOverride} />
      </Box>
    );
  }
  const painted = React.Children.toArray(children);
  const painters = roots ?? (painted.length === 1 ? [source] : []);
  const paired = painters.length === painted.length;
  if (!paired) log.warn('roots:unscoped', { guest, source, roots: painters, children: painted.length });
  const main = paired
    ? painted.map((child, index) => {
        const trait = painters[index];
        const orbital = orbitalsByTrait.get(trait);
        return orbital === undefined
          ? <React.Fragment key={`${index}:${trait}`}>{child}</React.Fragment>
          : <TraitScopeProvider key={`${index}:${trait}`} orbital={orbital} trait={trait} guest>{child}</TraitScopeProvider>;
      })
    : children;
  return (
    <EntitySchemaProvider orbitalsByTrait={orbitalsByTrait} guest>
    <UISlotProvider>
      {paints !== undefined && <SeedGuestPaints paints={paints} />}
      {inHostRouter ? <HostHrefBaseProbe onBase={setHostHrefBase} /> : null}
      <Box data-guest-frame="" fullWidth fullHeight className="relative" style={{ contain: 'layout' }}>
        <Box ref={frameRef} fullWidth fullHeight className="relative overflow-auto">
          <OrbitalThemeProvider theme={theme} override={themeOverride}>
            {route === undefined
              ? <UISlotRenderer hudMode="inline" includeHud main={main} />
              : <CurrentPagePathProvider value={route}><UISlotRenderer hudMode="inline" includeHud main={main} /></CurrentPagePathProvider>}
          </OrbitalThemeProvider>
        </Box>
      </Box>
    </UISlotProvider>
    </EntitySchemaProvider>
  );
};

GuestView.displayName = 'GuestView';

export default GuestView;
