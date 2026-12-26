// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, renderHook, waitFor } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import type { EventTransport } from '../../index';
import { ServerBridgeProvider, useServerBridge } from '../ServerBridge';

const schema = (name: string): OrbitalSchema => ({ name, version: '1.0.0', orbitals: [] });

function recording(): { transport: EventTransport; calls: string[]; land: () => void } {
  const calls: string[] = [];
  const held: Array<() => void> = [];
  const transport: EventTransport = {
    async register(s) {
      calls.push(`register:${s.name}`);
      return { success: true, answer: { kind: 'unreachable', message: 'unused' } };
    },
    unregister() {
      calls.push('unregister');
      return new Promise<void>((resolve) => held.push(() => { calls.push('unregistered'); resolve(); }));
    },
    async send() { throw new Error('unused'); },
    async post() { return { kind: 'unreachable', message: 'unused' }; },
  };
  return { transport, calls, land: () => held.splice(0).forEach((r) => r()) };
}

const bridge = (s: OrbitalSchema, transport: EventTransport, key?: string) => (
  <ServerBridgeProvider key={key} schema={s} transport={transport}>{null}</ServerBridgeProvider>
);

describe('ServerBridge register order', () => {
  it('registers a swapped schema only after the previous unregister landed', async () => {
    const { transport, calls, land } = recording();
    const view = render(bridge(schema('a'), transport));
    view.rerender(bridge(schema('b'), transport));
    await Promise.resolve();
    expect(calls).toEqual(['register:a', 'unregister']);
    land();
    await waitFor(() => expect(calls).toEqual(['register:a', 'unregister', 'unregistered', 'register:b']));
    view.unmount();
    land();
  });

  it('holds the order across a remounted provider', async () => {
    const { transport, calls, land } = recording();
    const view = render(bridge(schema('a'), transport, '1'));
    view.rerender(bridge(schema('a'), transport, '2'));
    await Promise.resolve();
    expect(calls).toEqual(['register:a', 'unregister']);
    land();
    await waitFor(() => expect(calls).toEqual(['register:a', 'unregister', 'unregistered', 'register:a']));
    view.unmount();
    land();
  });

  it('control: a first mount registers at once', () => {
    const { transport, calls, land } = recording();
    const view = render(bridge(schema('a'), transport));
    expect(calls).toEqual(['register:a']);
    view.unmount();
    land();
  });
});

describe('useServerBridge identity', () => {
  it('answers one transport across renders with no provider', () => {
    const { result, rerender } = renderHook(() => useServerBridge());
    const first = result.current.transport;
    rerender();
    expect(result.current.transport).toBe(first);
  });

  it('control: inside a provider it answers the given transport', () => {
    const { transport, land } = recording();
    const { result, unmount } = renderHook(() => useServerBridge(), {
      wrapper: ({ children }) => <ServerBridgeProvider schema={schema('a')} transport={transport}>{children}</ServerBridgeProvider>,
    });
    expect(result.current.transport).toBe(transport);
    unmount();
    land();
  });
});
