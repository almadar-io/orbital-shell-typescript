// @vitest-environment jsdom
/**
 * A card mounts its live preview only while in view and zoomed past `previewMinZoom`; otherwise it is a static
 * card with the orbital's name and icon.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReactFlow, ReactFlowProvider, useStoreApi, type Node } from '@xyflow/react';
import type { OrbitalSchema } from '@almadar/core';
import { OrbPreviewNode, PatternSelectionContext, CanvasPreviewMinZoomContext } from '../OrbPreviewNode';
import { CanvasDndProvider } from '../../../../hooks/useCanvasDnd';
import { type PreviewNodeData } from '../../../../lib/avl-preview-converter';
import { TEST_TYPE_CONTRACT_VERSION } from '../../../../test-support/kernel-engine';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

function schema(): OrbitalSchema {
  return {
    typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
    name: 'static-app',
    version: '1.0.0',
    orbitals: [
      {
        name: 'Counter',
        entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [
          {
            name: 'Clicker',
            dispatch: 'client',
            linkedEntity: 'Item',
            stateMachine: {
              states: [{ name: 'idle', isInitial: true }],
              events: [],
              transitions: [
                { from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'button', label: 'Go', action: 'GO' }]] },
              ],
            },
          },
        ],
        pages: [{ name: 'Main', path: '/main', traits: [{ ref: 'Clicker' }] }],
      },
    ],
  } as OrbitalSchema;
}

function Viewport({ zoom }: { zoom: number }) {
  const store = useStoreApi();
  React.useEffect(() => {
    store.setState({ transform: [0, 0, zoom], width: 800, height: 600 });
  }, [store, zoom]);
  return null;
}

function renderCard(minZoom: number, zoom: number) {
  const data: PreviewNodeData = { orbitalName: 'Counter', patterns: [], eventSources: [], _fullSchema: schema() };
  const nodes: Node[] = [{ id: 'card-1', type: 'preview', position: { x: 0, y: 0 }, data: data as unknown as Record<string, unknown> }];
  render(
    <div style={{ width: 800, height: 600 }}>
      <ReactFlowProvider>
        <CanvasDndProvider>
          <CanvasPreviewMinZoomContext.Provider value={minZoom}>
            <PatternSelectionContext.Provider value={{ selected: null, select: vi.fn() }}>
              <ReactFlow nodes={nodes} nodeTypes={{ preview: OrbPreviewNode }} width={800} height={600}><Viewport zoom={zoom} /></ReactFlow>
            </PatternSelectionContext.Provider>
          </CanvasPreviewMinZoomContext.Provider>
        </CanvasDndProvider>
      </ReactFlowProvider>
    </div>,
  );
}

describe('OrbPreviewNode static card', () => {
  it('below the zoom threshold the card is its name and icon, with no live preview', async () => {
    renderCard(0.5, 0.2);
    expect(await screen.findByTestId('orb-preview-static-Counter')).toBeTruthy();
    expect(screen.queryByText('Go')).toBeNull();
  });

  it('control: above the threshold and in view the live preview mounts', async () => {
    renderCard(0.5, 1);
    expect(await screen.findByText('Go')).toBeTruthy();
    expect(screen.queryByTestId('orb-preview-static-Counter')).toBeNull();
  });
});
