/**
 * A client tick whose effects write a browser-stored entity (drift D-1): the tick's `persist` goes
 * to the browser store as a `runTick` leg instead of being dropped, so the row it writes is there
 * for the next fetch.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import { OrbPreview } from '../OrbPreview';
import { clientProgram, withInstances } from '../../test-support/lolo-program';

const program = (tick: string, failure: { arm: string; emit: string }) => `app ticks [
  version: "1.0.0"
]

orbital Books {
  entity Invoice [persistent: invoices, browser] {
    @create anyone
    @read true
    @update anyone
    id : string!
    client : string = ""
  }

  entity Beat [runtime] {
    id : string!
  }

  trait InvoiceList -> Invoice [client] {
    initial: loading

    state loading {
      INIT -> loading
        (fetch Invoice { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
      LOAD_FAILED -> loading
        (render-ui main { type: "typography", variant: "body", content: "The invoices failed to load" })
      LOADED -> browsing
        (render-ui main { type: "data-grid", entity: @payload.data, itemClickEvent: "OPEN", fields: [{ name: "client", label: "Client" }] })
    }

    state browsing {
      INIT -> loading
        (fetch Invoice { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
      OPEN -> browsing
      RELOAD -> loading
        (fetch Invoice { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
    }

    listens {
      RELOAD {
        id : string
      }
      Autosave.ADDED -> RELOAD
    }

    emits {
      OPEN -> internal {
        row : @entity
        id : string
      }
      LOADED -> internal {
        data : [Invoice]
      }
      LOAD_FAILED -> internal {
        error : string
      }
    }
  }

  trait Autosave -> Beat [client] {
    initial: running

    state running {
      INIT -> running
${failure.arm}    }

${tick}    emits {
      ADDED -> external {
        id : string
      }
${failure.emit}    }
  }

  page "/" as Home -> InvoiceList, Autosave
}
`;

const writes = `    ticks {
      autosave every 40ms
        (persist upsert Invoice { id: "INV-TICK", client: "Ticked Co" } { emit: { success: ADDED, failure: SAVE_FAILED } })
    }

`;
const saveFailed = {
  arm: `      SAVE_FAILED -> running
        (render-ui main { type: "typography", variant: "body", content: "Autosave failed" })
`,
  emit: `      SAVE_FAILED -> internal {
        error : string
      }
`,
};
const noFailure = { arm: '', emit: '' };

const writesNothing = `    ticks {
      autosave every 40ms
        (emit ADDED { id: "none" })
    }

`;

function schema(name: string, tick: string, failure: { arm: string; emit: string }): OrbitalSchema {
  return { ...withInstances(clientProgram(program(tick, failure)), 'Invoice', [{ id: 'INV-1042', client: 'Noor Logistics' }]), name };
}

describe('OrbPreview — a tick writing a browser-stored entity', () => {
  it('stores the row the tick writes, and the refetch shows it', async () => {
    render(<OrbPreview schema={schema(`tick-books-${Math.random()}`, writes, saveFailed)} isolated />);
    expect(await screen.findByText('Noor Logistics')).toBeTruthy();
    expect(await screen.findByText('Ticked Co', {}, { timeout: 15_000 })).toBeTruthy();
  }, 30_000);

  it('control: a tick that writes no row leaves the list as it was', async () => {
    render(<OrbPreview schema={schema(`tick-books-${Math.random()}`, writesNothing, noFailure)} isolated />);
    expect(await screen.findByText('Noor Logistics')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText('Ticked Co')).toBeNull();
  }, 30_000);
});

const serverTicks = `app server-ticks [
  version: "1.0.0"
]

orbital Pulse {
  entity Note [persistent: notes, browser] {
    @create anyone
    @read true
    id : string!
  }

  entity Beat [runtime] {
    id : string!
    n : number = 0
  }

  trait Beater -> Beat {
    initial: idle

    state idle {
      INIT -> idle
        (render-ui main { type: "typography", variant: "body", content: "waiting" })
    }

    ticks {
      pulse every 30ms
        (set @entity.n (+ @entity.n 1))
        (render-ui main { type: "typography", variant: "body", content: (str/concat "beats " @entity.n) })
    }
  }

  page "/" as Home -> Beater
}
`;

describe('OrbPreview — a server trait\'s tick with a store and no transport', () => {
  it('paints the count the local kernel\'s clock advances', async () => {
    render(<OrbPreview schema={{ ...clientProgram(serverTicks), name: `server-ticks-${Math.random()}` }} isolated />);
    expect(await screen.findByText(/^beats ([3-9]|[1-9]\d+)$/, {}, { timeout: 15_000 })).toBeTruthy();
  }, 30_000);
});
