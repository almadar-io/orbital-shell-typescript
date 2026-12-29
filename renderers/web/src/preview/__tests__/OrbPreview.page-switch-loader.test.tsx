// @vitest-environment jsdom
/** Between a page switch and the new page's first drawing the opening placeholder is on screen. */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

const HELPER = `  trait Helper -> HomeView [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui floating { type: button, label: "Help", action: "HELP" })
      HELP -> idle
    }
  }`;

const app = (action: string, access = 'public', helper = false): OrbitalSchema => clientProgram(`app switch-loader [
  version: "1.0.0"
  signIn: "/login"
]

orbital Notes {
  entity NoteModel [persistent: notes] {
    id : string!
    title : string = ""
    @create anyone
    @read true
    @read public "a test list every visitor sees"
    @update anyone
    @delete (= @user.program true)
  }
  entity NoteView [runtime] {
    id : string!
    title : string = ""
  }
  entity HomeView [runtime] {
    id : string!
  }

  trait Home -> HomeView [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: page-header, title: "Home page", actions: [${action}] })
      STAY -> idle
    }
  }

  trait Model -> NoteModel {
    initial: idle
    state idle {
      INIT -> idle
        (persist create NoteModel { title: "Notes page" } { emit: { success: STORED, failure: LOST } })
      LOST -> idle
        (notify error ?error)
      STORED -> idle
        (emit NOTES_READ { title: "Notes page" })
    }
    emits {
      STORED -> internal { id : string! }
      LOST -> internal { error : string! }
      NOTES_READ -> external { title : string! }
    }
  }

  trait View -> NoteView [client] {
    initial: idle
    state idle {
      INIT -> idle
      NOTES_READ -> idle
        (set @entity.title ?title)
        (render-ui main { type: typography, variant: body, content: @entity.title })
    }
    listens {
      NOTES_READ { title : string! }
      Model.NOTES_READ -> NOTES_READ
    }
  }

${helper ? HELPER : ''}

  page "/" as HomePage -> Home [access: public]
  page "/notes" as NotePage -> Model, View${helper ? ', Helper' : ''} [access: ${access}]
}
`);

function gated(s: OrbitalSchema, refuse?: number): { transport: EventTransport; release: () => void } {
  const engine = loadTestKernel().then((kernel) => openLocalKernel({ kernel, schema: s, halves: 'split', persistence: nativeMemoryPersistence(kernel), clockMoved: () => undefined }));
  const base = createInProcessTransport(async (orbital, request) => evaluateOnKernel({ engine: await engine, orbital }, request, request.locale), { carriesCircuitState: false });
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return {
    release: () => release(),
    transport: {
      ...base,
      async post(orbital, request) {
        await gate;
        return refuse === undefined ? base.post(orbital, request) : { kind: 'answered', status: refuse, body: '{"error":"Too many requests"}' };
      },
    },
  };
}

const later = (ms = 100): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** The page is entered and its server has not answered: past the short wait for the kernel's own answer. */
async function whileTheServerIsSilent(): Promise<void> {
  await waitFor(() => expect(screen.queryByText('Home page')).toBeNull(), { timeout: 8000 });
  await later(1000);
  expect(screen.getByTestId('page-opening')).toBeTruthy();
}
const open = '{ label: "Open notes", navigatesTo: "/notes" }';

describe('the page switch placeholder', { timeout: 30_000 }, () => {
  it('is on screen until the new page draws, then gone', async () => {
    const s = app(open);
    const { transport, release } = gated(s);
    render(<OrbPreview schema={s} transport={transport} isolated />);
    fireEvent.click(await screen.findByText('Open notes'));
    await whileTheServerIsSilent();
    release();
    await screen.findByText('Notes page', {}, { timeout: 8000 });
    expect(screen.queryByTestId('page-opening')).toBeNull();
  });

  it('stays while only a floating button is drawn over an empty page', async () => {
    const s = app(open, 'public', true);
    const { transport, release } = gated(s);
    render(<OrbPreview schema={s} transport={transport} isolated />);
    fireEvent.click(await screen.findByText('Open notes'));
    await screen.findByText('Help', {}, { timeout: 8000 });
    await whileTheServerIsSilent();
    release();
    await screen.findByText('Notes page', {}, { timeout: 8000 });
    expect(screen.queryByTestId('page-opening')).toBeNull();
  });

  it('is gone when the server refuses the page', async () => {
    const s = app(open);
    const { transport, release } = gated(s, 429);
    render(<OrbPreview schema={s} transport={transport} isolated />);
    fireEvent.click(await screen.findByText('Open notes'));
    await whileTheServerIsSilent();
    release();
    await screen.findByText(/Too many requests/);
    expect(screen.queryByTestId('page-opening')).toBeNull();
  });

  it('is gone when the page is denied', async () => {
    render(<OrbPreview schema={app(open, 'authenticated')} authority="anonymous" isolated />);
    fireEvent.click(await screen.findByText('Open notes'));
    await later();
    expect(screen.queryByTestId('page-opening')).toBeNull();
  });

  it('control: a press that opens no page shows none', async () => {
    render(<OrbPreview schema={app(`${open}, { label: "Stay", event: STAY }`)} isolated />);
    fireEvent.click(await screen.findByText('Stay'));
    await waitFor(() => expect(screen.queryByTestId('page-opening')).toBeNull());
    await later();
    expect(screen.queryByTestId('page-opening')).toBeNull();
    expect(screen.getByText('Home page')).toBeTruthy();
  });
});
