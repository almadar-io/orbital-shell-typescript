'use client';

/**
 * ServerBridge - Lightweight client-server bridge for OrbPreview.
 *
 * When OrbPreview is given a `serverUrl`, this provider:
 * 1. Registers the schema with the server on mount
 * 2. Forwards trait events to the server after local processing
 * 3. Applies server clientEffectsByTrait (render-ui with entity data) to slots via event bus
 * 4. Propagates server-emitted events through the local EventBus
 * 5. Unregisters on unmount
 *
 * Entity data flows through EntityStore. The server response contains
 * both `data` (entity records) and `clientEffectsByTrait` (render-ui patterns).
 * OrbPreview advances EntityStore from response data; SlotContentRenderer
 * subscribes via useEntityRef for reactive resolution.
 *
 * @packageDocumentation
 */

import { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { OrbitalSchema } from '@almadar/core';
import type { LegAnswer } from '@almadar/core/kernel-wire';
import type { EventTransport, AccessTokenProvider } from '../index';
import { kernelRefusalOf } from '../lib/kernel-refusal';
import { createHttpTransport as createRuntimeHttpTransport } from '@almadar/shell-runtime/client/EventTransport';
import { createLogger } from '@almadar/logger';

const log = createLogger('almadar:ui:server-bridge');

// `EventTransport` (plan P5, `docs/Almadar_Runtime_Stateless_Stateful_PLAN.md`
// §4.2) is the ONE owner of the HTTP request/response leg. This provider is
// a thin context around it — register/unregister lifecycle + `connected` +
// the register answer — not a second transport implementation and not a
// second event-evaluation composition. Sending an event, folding its
// response, and re-fanning cascade events are ALL `@almadar/ui`'s client
// role now (`hooks/circuit/useCircuitKernel.ts`'s kernel client):
// the old `sendEvent`/`reEmitServerEvent`/`tickRelay`/`commandPump` two-
// bus-hop apparatus is gone with them — `applyOrbitalEventResponse`'s
// in-process fold makes the rebroadcast-ordering problem this provider used
// to solve by deferral structurally impossible instead (no bus hop to order).

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ServerBridgeContextValue {
  connected: boolean;
  /** The host's register reply as it came (`EventTransportRegisterResult.answer`), which the client kernel reads; absent until `register()` resolves. */
  registered: LegAnswer | undefined;
  /** Registers the program with the host again and answers its reply: the kernel asks after one that declared nothing. */
  register: () => Promise<LegAnswer>;
  /** `register()` has resolved, so `registered` is the host's answer. */
  topologyKnown: boolean;
  /** The ONE transport this bridge manages the register/unregister
   *  lifecycle for — `useCircuitKernel` dispatches through it directly. */
  transport: EventTransport;
}

/**
 * @deprecated Alias for `@almadar/runtime`'s `EventTransport` (plan P5) —
 * kept only because in-package consumers (`OrbPreview.tsx`) still import the name.
 * Import `EventTransport` directly in new code.
 */
export type ServerBridgeTransport = EventTransport;

// `AccessTokenProvider` is `@almadar/runtime`'s (imported above) — re-exported
// below for consumers that import it from this module.
export type { AccessTokenProvider };

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const ServerBridgeContext = createContext<ServerBridgeContextValue | null>(null);

// One identity for every render: callers memoize on the transport.
const NO_BRIDGE: ServerBridgeContextValue = {
  connected: false,
  registered: undefined,
  register: async () => ({ kind: 'unreachable', message: 'useServerBridge: no ServerBridgeProvider in the component tree' }),
  topologyKnown: false,
  transport: {
    async register() { return { success: false, answer: { kind: 'unreachable', message: 'useServerBridge: no ServerBridgeProvider in the component tree' } }; },
    async unregister() {},
    async send() { throw new Error('useServerBridge: no ServerBridgeProvider in the component tree'); },
    async post() { return { kind: 'unreachable', message: 'useServerBridge: no ServerBridgeProvider in the component tree' }; },
  },
};

/** Unregisters still in flight, per host: a register sent before one lands could be deleted by it. */
const leaving = new Map<EventTransport | string, Promise<void>>();

/**
 * Access the server bridge. Returns a no-op stub when outside the provider —
 * `useCircuitKernel` treats an absent/no-op transport as offline (plan G7).
 */
export function useServerBridge(): ServerBridgeContextValue {
  return useContext(ServerBridgeContext) ?? NO_BRIDGE;
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export interface ServerBridgeProviderProps {
  schema: OrbitalSchema;
  /** HTTP server URL (canonical playground-runtime / apps/builder-server). */
  serverUrl?: string;
  /**
   * Custom `EventTransport` (plan P5, `@almadar/runtime`). Use this for
   * in-process execution (e.g. an in-process test harness invokes
   * `OrbitalServerRuntime.processOrbitalEvent` directly via
   * `createInProcessTransport`). Mutually exclusive with `serverUrl`.
   */
  transport?: EventTransport;
  /**
   * Bearer token for the HTTP transport (`Authorization` on every fetch, and on the
   * request that mints the SSE stream's single-use ticket, since EventSource cannot set headers).
   * Ignored with a custom `transport`.
   */
  getAccessToken?: AccessTokenProvider;
  children: ReactNode;
}

export function ServerBridgeProvider({
  schema,
  serverUrl,
  transport: customTransport,
  getAccessToken,
  children,
}: ServerBridgeProviderProps) {
  if (!serverUrl && !customTransport) {
    throw new Error('ServerBridgeProvider requires either serverUrl or transport');
  }
  if (serverUrl && customTransport) {
    throw new Error('ServerBridgeProvider accepts serverUrl OR transport, not both');
  }

  const [connected, setConnected] = useState(false);
  const [registered, setRegistered] = useState<LegAnswer | undefined>(undefined);
  const [topologyKnown, setTopologyKnown] = useState(false);

  // Resolve the transport: custom takes precedence (only one is set per the
  // mutual-exclusion check above). `@almadar/runtime`'s `createHttpTransport`
  // (plan P5) is the ONE owner of the HTTP leg — this provider builds an
  // instance of it rather than implementing a second one.
  const transport = useMemo<EventTransport>(
    () => customTransport ?? createRuntimeHttpTransport({ serverUrl: serverUrl!, refusalOf: kernelRefusalOf, getAccessToken }),
    [serverUrl, customTransport, getAccessToken],
  );

  const registerSchema = useCallback(
    async () => transport.register(schema),
    [schema, transport],
  );

  const registerAgain = useCallback(
    async () => (await registerSchema()).answer,
    [registerSchema],
  );

  const unregisterSchema = useCallback(
    async () => transport.unregister(),
    [transport],
  );

  // Register on mount, unregister on unmount. `useCircuitKernel` dispatches
  // through `transport` directly (post/fold/push-ingress all live in the
  // client role now) — this effect owns only the register/unregister
  // lifecycle + the `connected`/`registered` facts.
  useEffect(() => {
    if (!schema) return;

    let cancelled = false;
    const host = customTransport ?? serverUrl!;
    const register = async (): Promise<void> => {
      if (cancelled) return;
      const result = await registerSchema();
      if (cancelled) return;
      setConnected(result.success);
      setRegistered(result.answer);
      setTopologyKnown(true);
    };
    const pending = leaving.get(host);
    void (pending === undefined ? register() : pending.then(register));

    return () => {
      cancelled = true;
      setConnected(false);
      setTopologyKnown(false);
      setRegistered(undefined);
      const gone: Promise<void> = Promise.all([leaving.get(host), unregisterSchema().catch((error: Error) => {
        log.warn('unregister-failed', { error: error.message });
      })]).then(() => {
        if (leaving.get(host) === gone) leaving.delete(host);
      });
      leaving.set(host, gone);
    };
  }, [schema, registerSchema, unregisterSchema, customTransport, serverUrl]);

  return (
    <ServerBridgeContext.Provider value={{ connected, registered, register: registerAgain, topologyKnown, transport }}>
      {children}
    </ServerBridgeContext.Provider>
  );
}
