// @vitest-environment jsdom
/** The "server unreachable" banner stands only while the bridge is not connected. */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OrbitalSchema } from '@almadar/core';
import type { EventTransport } from '../../index';
import { OrbPreview } from '../OrbPreview';
import { statelessKernelTransport } from '../../test-support/stateless-kernel';
import { TEST_TYPE_CONTRACT_VERSION } from '../../test-support/kernel-engine';

const BANNER = /Preview server unreachable/;

function schema(): OrbitalSchema {
  return {
    typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
    name: 'server-banner',
    version: '1.0.0',
    orbitals: [{
      name: 'NoteOrbital',
      entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'NoteList',
        linkedEntity: 'Note',
        stateMachine: {
          states: [{ name: 'ready', isInitial: true }],
          events: [],
          transitions: [{ from: 'ready', to: 'ready', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content: 'shown' }]] }],
        },
      }],
      pages: [{ name: 'NotePage', path: '/notes', traits: [{ ref: 'NoteList' }] }],
    }],
  } as OrbitalSchema;
}

function registering(s: OrbitalSchema, gate: Promise<void>): EventTransport {
  const base = statelessKernelTransport(s);
  return {
    ...base,
    async register(arg) {
      await gate;
      return base.register(arg);
    },
  };
}

function preview(gate: Promise<void>) {
  const s = schema();
  return render(
    <MemoryRouter>
      <OrbPreview schema={s} transport={registering(s, gate)} initialPagePath="/notes" localFallbackTimeoutMs={20} isolated />
    </MemoryRouter>,
  );
}

describe('OrbPreview server banner', () => {
  it('goes away once a slow registration lands', async () => {
    let land: () => void = () => undefined;
    preview(new Promise<void>((resolve) => { land = resolve; }));
    await screen.findByText(BANNER, {}, { timeout: 10_000 });
    land();
    await waitFor(() => expect(screen.queryByText(BANNER)).toBeNull(), { timeout: 10_000 });
  }, 30_000);

  it('control: stays while the registration has not landed', async () => {
    preview(new Promise<void>(() => undefined));
    await screen.findByText(BANNER, {}, { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 60));
    expect(screen.queryByText(BANNER)).not.toBeNull();
  }, 30_000);
});
