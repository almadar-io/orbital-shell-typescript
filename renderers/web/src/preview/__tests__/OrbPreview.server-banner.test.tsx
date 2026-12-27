// @vitest-environment jsdom
/** The "server unreachable" banner is the register's answer; the shell times nothing. */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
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

function preview(register: EventTransport['register'] | undefined) {
  const s = schema();
  const base = statelessKernelTransport(s);
  return render(
    <MemoryRouter>
      <OrbPreview schema={s} transport={register === undefined ? base : { ...base, register }} initialPagePath="/notes" isolated />
    </MemoryRouter>,
  );
}

describe('OrbPreview server banner', () => {
  it('a registration still in flight is not called unreachable', async () => {
    preview(() => new Promise<never>(() => undefined));
    await new Promise((r) => setTimeout(r, 5_500));
    expect(screen.queryByText(BANNER)).toBeNull();
  }, 30_000);

  it('control: a register that answers unreachable shows the banner', async () => {
    preview(async () => ({ success: false, answer: { kind: 'unreachable', message: 'down' } }));
    await screen.findByText(BANNER, {}, { timeout: 10_000 });
  }, 30_000);

  it('control: a register that succeeds shows the page and no banner', async () => {
    preview(undefined);
    await screen.findByText('shown', {}, { timeout: 10_000 });
    expect(screen.queryByText(BANNER)).toBeNull();
  }, 30_000);
});
