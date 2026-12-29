// @vitest-environment jsdom
/** While the server is silent a page is its own drawing with the data missing: what the browser knows is real, what the answer brings draws its loading form. */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OrbitalSchema } from '@almadar/core';
import type { EventTransport } from '../../index';
import { OrbPreview } from '../OrbPreview';
import { createInProcessTransport, evaluateOnKernel } from '@almadar/shell-runtime';
import { nativeMemoryPersistence, openLocalKernel } from '../../runtime/index';
import { loadTestKernel } from '../../test-support/kernel-engine';
import { clientProgram } from '../../test-support/lolo-program';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const app = (): OrbitalSchema => clientProgram(`app page-without-data [
  version: "1.0.0"
]

orbital Clients {
  entity Client [persistent: clients] {
    id : string!
    name : string!
    status : string = "active"
    @create anyone
    @read true
    @read public "a test list every visitor sees"
    @update anyone
    @delete (= @user.program true)
  }
  entity HomeView [runtime] {
    id : string!
  }
  trait Home -> HomeView [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: page-header, title: "Home", actions: [{ label: "Open clients", navigatesTo: "/clients" }] })
    }
  }
  trait ClientList -> Client {
    initial: loading
    state loading {
      INIT -> loading
        (fetch Client { limit: 50, emit: { success: CLIENTS_LOADED, failure: CLIENTS_FAILED } })
      CLIENTS_LOADED -> shown
        (render-ui main { type: stack, direction: vertical, children: [
          { type: page-header, title: "All clients" },
          { type: stat-display, label: "Clients in total", value: (array/len ?data) },
          { type: table-view, columns: [{ key: "name", header: "Client name" }, { key: "status", header: "Status" }], entity: ?data, itemClickEvent: OPENED }
        ] })
      CLIENTS_FAILED -> loading
        (render-ui main { type: error-state, title: "Could not load", message: ?error })
    }
    state shown {
      OPENED -> shown
      INIT -> loading
        (fetch Client { limit: 50, emit: { success: CLIENTS_LOADED, failure: CLIENTS_FAILED } })
    }
    listens {
      OPENED { id : string, row : Client }
    }
    emits {
      CLIENTS_LOADED -> internal { data : [Client]! }
      CLIENTS_FAILED -> internal { error : string, code : string }
    }
  }
  page "/" as HomePage -> Home [access: public]
  page "/clients" as ClientsPage -> ClientList [access: public]
}
`);

const framed = (): OrbitalSchema => clientProgram(`app page-of-one-part [
  version: "1.0.0"
]

orbital Main {
  entity HomeView [runtime] {
    id : string!
  }
  trait Home -> HomeView [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: page-header, title: "Home", actions: [{ label: "Open framed", navigatesTo: "/framed" }] })
    }
  }
  trait Frame -> HomeView {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: stack, children: [@trait.Inside] })
    }
  }
  trait Inside -> HomeView [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: page-header, title: "Inside the frame" })
    }
  }
  page "/" as HomePage -> Home [access: public]
  page "/framed" as FramedPage -> Frame, Inside [access: public]
}
`);

/** An imported list's whole drawing is its kept view, which lowers to the bare reference. */
function drawingOnlyAPart(s: OrbitalSchema): OrbitalSchema {
  const frame = s.orbitals.flatMap((o) => o.traits ?? []).find((t) => typeof t === 'object' && t.name === 'Frame');
  const effects = frame !== undefined && typeof frame === 'object' && 'stateMachine' in frame ? frame.stateMachine?.transitions?.[0]?.effects : undefined;
  expect(effects).toEqual([['render-ui', 'main', expect.objectContaining({ children: ['@trait.Inside'] })]]);
  effects?.splice(0, 1, ['render-ui', 'main', '@trait.Inside']);
  return s;
}

function serverOf(s: OrbitalSchema): { transport: EventTransport; silence: () => void; release: () => void } {
  const engine = loadTestKernel().then(async (kernel) => {
    const persistence = nativeMemoryPersistence(kernel);
    await persistence.create('clients', { id: 'c1', name: 'Noor Logistics', status: 'active' });
    return openLocalKernel({ kernel, schema: s, halves: 'split', persistence, clockMoved: () => undefined });
  });
  const base = createInProcessTransport(async (orbital, request) => evaluateOnKernel({ engine: await engine, orbital }, request, request.locale), { carriesCircuitState: false });
  let gate = Promise.resolve();
  let release = (): void => undefined;
  return {
    silence: () => { gate = new Promise<void>((resolve) => { release = resolve; }); },
    release: () => release(),
    transport: { ...base, async post(orbital, request) { await gate; return base.post(orbital, request); } },
  };
}

describe('a page whose server has not answered', { timeout: 60_000 }, () => {
  it('is its own drawing without the data, then the same drawing with it', async () => {
    const s = app();
    const { transport, silence, release } = serverOf(s);
    render(<MemoryRouter><OrbPreview schema={s} transport={transport} isolated /></MemoryRouter>);
    const open = await screen.findByText('Open clients', {}, { timeout: 8000 });
    silence();
    fireEvent.click(open);

    await screen.findByText('All clients', {}, { timeout: 4000 });
    expect(screen.getByText('Clients in total')).toBeTruthy();
    expect(screen.getByText('Client name')).toBeTruthy();
    expect(screen.queryByText('Noor Logistics')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByText('Could not load')).toBeNull();

    release();
    await screen.findByText('Noor Logistics', {}, { timeout: 8000 });
    await waitFor(() => expect(screen.getAllByText('All clients')).toHaveLength(1));
  });

  it('opens when all its server part draws is another part', async () => {
    const s = drawingOnlyAPart(framed());
    const { transport, silence, release } = serverOf(s);
    render(<MemoryRouter><OrbPreview schema={s} transport={transport} isolated /></MemoryRouter>);
    const open = await screen.findByText('Open framed', {}, { timeout: 8000 });
    silence();
    fireEvent.click(open);
    await screen.findByText('Inside the frame', {}, { timeout: 4000 });
    release();
    await waitFor(() => expect(screen.getAllByText('Inside the frame')).toHaveLength(1));
  });
});
