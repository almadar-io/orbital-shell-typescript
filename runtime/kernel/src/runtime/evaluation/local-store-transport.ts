/**
 * An in-process transport over a local store: every request runs on the kernel opened over that store
 * (`openLocalKernel`), and this host answers its I/O. The offline preview and the browser-stored side of a
 * residence-routed host both use it.
 */
import type { BrowserTabPort, OnDeviceModelPorts, EventRequest, EventResponse, OrbitalSchema, PersistenceAdapter, RowQueryPage, RowSetRef } from '@almadar/core';
import { inlineTraitRefs } from '@almadar/core';
import { createLogger } from '@almadar/logger';
import type { EffectHandlers } from '../types.js';
import { KernelEngine, evaluateOnKernel, type LazyFile } from '../../kernel/engine.js';
import type { RefusedLazyFile } from '@almadar/core/kernel-wire';
import type { KernelHostPorts } from '../../kernel/host.js';
import type { OsHostPort } from '../../kernel/os-port.js';
import type { SecretPorts } from '../../kernel/secret-ports.js';
import type { KernelModule, ServerHalves } from '../../kernel/wire.js';
import { createInProcessTransport, type EventTransport, type FeedSink } from '../../client/EventTransport.js';
import { LiveFeeds } from './live-feeds.js';
import { InFlightCalls } from '../../effects/in-flight-calls.js';
import { defaultCallService } from '../../service/default-call-service.js';
import { routeByEntity } from './routed-persistence.js';

export interface LocalKernelOptions {
  /** The initialised `@almadar/kernel` module with its language already installed (`loadBrowserKernel`): opening a kernel installs nothing. */
  kernel: KernelModule;
  schema: OrbitalSchema;
  /** Whether another kernel (the view's) runs the other half of the program (EXEC-TICK-3). */
  halves: ServerHalves;
  /** Every row the kernel reads and writes (`localStorePersistence` over a browser store). */
  persistence: PersistenceAdapter;
  /** The kernel's next wake may be earlier (`KernelHostPorts.clockMoved`). */
  clockMoved: KernelHostPorts['clockMoved'];
  /** Answers every `call-service`; absent, the default provider. */
  callService?: EffectHandlers['callService'];
  /** The running app lent to `call-service` providers; absent, a provider reads the rows its viewer may read and dispatches no input. */
  servicePorts?: KernelHostPorts['servicePorts'];
  /** Where a follow-on call's outcome is dispatched; absent, nowhere. */
  deferCallOutcome?: KernelHostPorts['deferCallOutcome'];
  pageFacts?: KernelHostPorts['pageFacts'];
  hostActions?: KernelHostPorts['hostActions'];
  secretPorts?: SecretPorts;
  onDevice?: OnDeviceModelPorts;
  tabs?: BrowserTabPort;
  /** The host's `os` port (`createFetchOsHost` in a browser); absent, every `os` ask is denied. */
  os?: OsHostPort;
  /** The browser's GPU answerer (the kernel module's `GpuHost`), installed into the kernel; absent, every `gpu/` ask answers `unsupported`. */
  gpu?: KernelHostPorts['gpu'];
}

/** A local store's rows as the kernel holds them: browser-stored entities (`stores`, the kernel's map) in `store`, every other entity in `memory` (a native `MemoryStore` adapter). */
export function localStorePersistence(stores: Readonly<Record<string, string>>, store: PersistenceAdapter, memory: PersistenceAdapter): PersistenceAdapter {
  // The kernel declares capabilities by entity name and asks for rows by store name.
  return routeByEntity(new Set([...Object.keys(stores), ...Object.values(stores)]), store, memory);
}

/** A kernel over a local store, answering its I/O with `persistence` and the given ports. */
export function openLocalKernel(options: LocalKernelOptions): KernelEngine {
  const { schema, persistence } = options;
  const callService = options.callService ?? defaultCallService;
  const engine: KernelEngine = KernelEngine.open(options.kernel, { ...schema, orbitals: inlineTraitRefs(schema.orbitals) }, {
    persistence,
    clockMoved: options.clockMoved,
    callService: (service, action, params, context) => callService(service, action, params, context),
    programEffect: () => (op) => Promise.reject(new Error(`${op}: a local store host provides no program effects`)),
    inFlightCalls: new InFlightCalls(),
    servicePorts: options.servicePorts ?? ((caller, user, message) => ({
      caller,
      message,
      inputs: () => engine.externalInputs(),
      readableEntities: () => engine.readableEntities(),
      dispatchInput: () => Promise.reject(new Error('a local store host takes no input dispatch')),
      read: (entity) => engine.readEntityRows(entity, user, { orbital: caller.orbital }),
    })),
    deliverLive: (site) => {
      throw new Error(`${site.trait}.${site.event}: a local store host takes no live delivery`);
    },
    deferCallOutcome: options.deferCallOutcome ?? (() => undefined),
    ...(options.pageFacts !== undefined ? { pageFacts: options.pageFacts } : {}),
    ...(options.hostActions !== undefined ? { hostActions: options.hostActions } : {}),
    ...(options.secretPorts !== undefined ? { secretPorts: options.secretPorts } : {}),
    ...(options.onDevice !== undefined ? { onDevice: options.onDevice } : {}),
    ...(options.tabs !== undefined ? { tabs: options.tabs } : {}),
    ...(options.os !== undefined ? { os: options.os } : {}),
    ...(options.gpu !== undefined ? { gpu: options.gpu } : {}),
  }, options.halves);
  return engine;
}

export interface LocalStoreTransportOptions {
  /** The kernel the requests run on (`openLocalKernel`), or its promise while the kernel module loads. */
  kernelEngine: KernelEngine | Promise<KernelEngine>;
  /** The program the kernel runs; given, the transport resolves row-set references on that kernel. */
  schema?: OrbitalSchema;
  /** The page's locale, read per request: a request naming none runs in it, as a server request carries its viewer's. */
  locale?: () => string | undefined;
  /** Hears every answer the kernel gave a request. */
  answered?: (response: EventResponse) => void;
}

export function createLocalStoreTransport(options: LocalStoreTransportOptions): EventTransport {
  return createInProcessTransport(
    async (orbital: string, request: EventRequest) => {
      const response = await evaluateOnKernel(
        { engine: await options.kernelEngine, orbital },
        request,
        request.locale ?? options.locale?.(),
      );
      options.answered?.(response);
      return response;
    },
    {
      ...(options.schema !== undefined ? { resolveRows: resolveOn(options) } : {}),
    },
  );
}

function resolveOn(options: LocalStoreTransportOptions): (reference: RowSetRef) => Promise<RowQueryPage> {
  return async (reference) => resolveLocalRows(await options.kernelEngine, reference);
}

/** `reference` resolved on a local kernel: the kernel applies the session identity's `@read`, the host answers its row reads. */
export function resolveLocalRows(engine: KernelEngine, reference: RowSetRef): Promise<RowQueryPage> {
  const owner = engine.entityOwnerOrbital(reference.entityType);
  if (owner === undefined) return Promise.reject(new Error(`${reference.entityType}: no orbital of the local program declares this entity`));
  return engine.resolveRows(reference, { orbital: owner });
}

/** The ports a clocked transport hands the kernel it is opened over. */
export interface ClockedPorts {
  clockMoved: KernelHostPorts['clockMoved'];
  deferCallOutcome: NonNullable<KernelHostPorts['deferCallOutcome']>;
}

/** A run this host started on its own (a due tick, a follow-on call's outcome, a declared input), with its result. */
export type DispatchListener = (orbital: string, request: EventRequest, response: EventResponse) => void;

export interface ClockedLocalTransportOptions extends Omit<LocalStoreTransportOptions, 'kernelEngine'> {
  /** Opens the kernel over `ports` (`openLocalKernel`). */
  open: (ports: ClockedPorts) => KernelEngine | Promise<KernelEngine>;
}

export interface ClockedLocalTransport extends EventTransport {
  /** Run a request no view sent and tell the listeners its result. */
  dispatchOwn(orbital: string, request: EventRequest): Promise<EventResponse>;
  onDispatched(listener: DispatchListener): () => void;
  /** Keep the one wake timer at the instant the kernel names; answers its stop. */
  runClock(): () => void;
  /** Load the lazy files the page read into this transport's kernel, before a request for their traits is sent; answers the files it did not take. */
  loadLazyFiles(files: readonly LazyFile[]): Promise<RefusedLazyFile[]>;
}

const clockLog = createLogger('almadar:runtime:local-host:clock');

/** A local transport whose kernel is the host that steps its traits: it runs what that kernel names due. */
export function createClockedLocalTransport(options: ClockedLocalTransportOptions): ClockedLocalTransport {
  const listeners = new Set<DispatchListener>();
  let engine: KernelEngine | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  const feeds = new LiveFeeds();

  function arm(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!running || engine === undefined) return;
    const inMs = engine.nextWakeInMs(performance.now());
    if (inMs !== undefined) timer = setTimeout(wake, inMs);
  }
  function wake(): void {
    timer = undefined;
    if (engine === undefined) return;
    const drive = engine.driveDue(performance.now());
    for (const item of drive.relayed) feeds.publish(engine, item);
    for (const [orbital, requests] of Object.entries(drive.requests)) {
      for (const request of requests) run(orbital, request);
    }
    arm();
  }
  function run(orbital: string, request: EventRequest): void {
    void dispatchOwn(orbital, request).catch((error: Error) => {
      clockLog.error('dispatch:failed', { orbital, event: request.event, trait: request.targetTrait, tick: request.tick, error: error.message });
    });
  }

  const opened = options.open({
    clockMoved: arm,
    deferCallOutcome: () => ({ orbital, request }) => run(orbital, request),
  });
  if (opened instanceof Promise) {
    // A failed open reaches the first request through the transport.
    opened.then((ready) => {
      engine = ready;
      arm();
    }, () => undefined);
  } else {
    engine = opened;
  }
  const inner = createLocalStoreTransport({
    kernelEngine: opened,
    ...(options.schema !== undefined ? { schema: options.schema } : {}),
    ...(options.locale !== undefined ? { locale: options.locale } : {}),
    answered: (response) => {
      if (engine !== undefined && response.frames !== undefined) feeds.directAnswered(engine, response.frames);
    },
  });

  const send: EventTransport['send'] = async (orbital, request) => {
    try {
      return await inner.send(orbital, request);
    } finally {
      arm();
    }
  };
  async function dispatchOwn(orbital: string, request: EventRequest): Promise<EventResponse> {
    const response = await send(orbital, request);
    for (const listener of listeners) listener(orbital, request, response);
    return response;
  }
  function onDispatched(listener: DispatchListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /** The kernel's live stream of `clientId`, as the SSE frames a server would send. */
  function openLive(ready: KernelEngine, clientId: string | undefined, since: string | undefined, sink: FeedSink, failed: (error: Error) => void): () => void {
    return feeds.open(() => ready, clientId, since, {
      message: (frame) => {
        if (typeof frame !== 'object' || frame === null || Array.isArray(frame) || typeof frame['text'] !== 'string') {
          throw new Error(`kernel wire: a live frame carries no text: ${JSON.stringify(frame)}`);
        }
        sink.frame(typeof frame['id'] === 'string' ? frame['id'] : undefined, frame['text']);
      },
      failed,
    });
  }

  return {
    ...inner,
    send,
    post: (orbital, request) => inner.post(orbital, request).finally(() => arm()),
    dispatchOwn,
    onDispatched,
    openFeed(since, params, sink) {
      let closed = false;
      let stopLive: (() => void) | undefined;
      const shut = (): void => {
        closed = true;
        stop();
        stopLive?.();
        stopLive = undefined;
      };
      const failed = (error: Error): void => {
        if (closed) return;
        clockLog.error('feed:failed', { client: params['clientId'], error: error.message });
        shut();
        sink.closed(true);
      };
      // Opened is told only once the stream exists, before its first frame: the view's reopen backoff resets on it.
      let told = false;
      const tellOpened = (): void => {
        if (told) return;
        told = true;
        sink.opened();
      };
      const feed: FeedSink = {
        opened: tellOpened,
        closed: (refused) => sink.closed(refused),
        frame: (eventId, data) => {
          tellOpened();
          sink.frame(eventId, data);
        },
      };
      const stop = onDispatched((orbitalName, request, response) => {
        // A session's answer is its own; a request that names none is the program's.
        if (request.clientId !== undefined && request.clientId !== params['clientId']) return;
        try {
          feed.frame(undefined, JSON.stringify({ type: 'dispatch', orbitalName, request, response }));
        } catch (error) {
          failed(error instanceof Error ? error : new Error(String(error)));
        }
      });
      const start = (ready: KernelEngine): void => {
        if (closed) return;
        try {
          const close = openLive(ready, params['clientId'], since, feed, failed);
          // It failed while its first frames were read: the stream opened above is closed here.
          if (closed) {
            close();
            return;
          }
          stopLive = close;
          tellOpened();
        } catch (error) {
          failed(error instanceof Error ? error : new Error(String(error)));
        }
      };
      if (engine !== undefined) start(engine);
      else if (opened instanceof Promise) opened.then(start, failed);
      return shut;
    },
    async loadLazyFiles(files) {
      const refused = (await opened).loadLazyFiles(files);
      arm();
      return refused;
    },
    runClock() {
      running = true;
      arm();
      return () => {
        running = false;
        arm();
      };
    },
  };
}
