// @vitest-environment jsdom
/** One frame trait two pages list keeps its menu on screen through a page switch; each page fills its `content` slot. */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { OrbPreview } from '../OrbPreview';
import { clientProgram } from '../../test-support/lolo-program';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const page = (orbital: string, path: string, body: string, to: string): string => `
orbital ${orbital} {
  entity ${orbital}View [runtime] {
    id : string!
  }
  trait ${orbital}Content -> ${orbital}View [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui content { type: page-header, title: "${body}", actions: [{ label: "Go", navigatesTo: "${to}" }] })
    }
  }
  page "${path}" as ${orbital}Page -> AppFrame, ${orbital}Content [access: public]
}
`;

const app = clientProgram(`app shared-frame [
  version: "1.0.0"
]

orbital Frame {
  entity FrameView [runtime] {
    id : string!
  }
  trait AppFrame -> FrameView [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: stack, children: [{ type: typography, variant: body, content: "The menu" }, { type: ui-slot-component, slot: content }] })
    }
  }
}
${page('Notes', '/', 'Notes body', '/tasks')}
${page('Tasks', '/tasks', 'Tasks body', '/')}
`);

describe('a frame two pages share', { timeout: 30_000 }, () => {
  it('stays on screen while the page inside it changes', async () => {
    render(<OrbPreview schema={app} isolated />);
    await screen.findByText('Notes body', {}, { timeout: 8000 });
    const menu = screen.getByText('The menu');
    let gone = false;
    const watch = new MutationObserver(() => { gone ||= screen.queryByText('The menu') === null; });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    fireEvent.click(screen.getByText('Go'));
    await screen.findByText('Tasks body', {}, { timeout: 8000 });
    await waitFor(() => expect(screen.queryByText('Notes body')).toBeNull());
    watch.disconnect();
    expect(gone, 'the menu left the screen during the switch').toBe(false);
    expect(screen.getByText('The menu')).toBe(menu);
    expect(screen.getAllByText('Tasks body')).toHaveLength(1);
  });
});
