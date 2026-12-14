// @vitest-environment jsdom
/**
 * A canvas whose card previews are pictures (`inertPreviews`) keeps each preview out of the keyboard, the
 * pointer and the accessibility tree, and offers no Play; a canvas without it keeps the live, editable card.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import type { OrbitalSchema } from '@almadar/core';
import { OrbPreviewNode, PatternSelectionContext, CardPreviewInertContext } from '../OrbPreviewNode';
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
    name: 'pause-app',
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
              states: [{ name: 'idle', isInitial: true }, { name: 'done' }],
              events: [],
              transitions: [
                { from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'button', label: 'Go', action: 'GO' }]] },
                { from: 'idle', to: 'done', event: 'GO', effects: [['render-ui', 'main', { type: 'typography', content: 'Went' }]] },
              ],
            },
          },
        ],
        pages: [{ name: 'Main', path: '/main', traits: [{ ref: 'Clicker' }] }],
      },
    ],
  } as OrbitalSchema;
}

function nodeProps(data: PreviewNodeData): NodeProps {
  return {
    id: 'card-1',
    type: 'orbPreview',
    data,
    selected: false,
    dragging: false,
    draggable: true,
    selectable: true,
    deletable: true,
    isConnectable: true,
    zIndex: 0,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
  };
}

function renderCard(inert: boolean) {
  const data: PreviewNodeData = { orbitalName: 'Counter', patterns: [], eventSources: [], _fullSchema: schema() };
  render(
    <ReactFlowProvider>
      <CanvasDndProvider>
        <CardPreviewInertContext.Provider value={inert}>
          <PatternSelectionContext.Provider value={{ selected: null, select: vi.fn() }}>
            <OrbPreviewNode {...nodeProps(data)} />
          </PatternSelectionContext.Provider>
        </CardPreviewInertContext.Provider>
      </CanvasDndProvider>
    </ReactFlowProvider>,
  );
}

describe('OrbPreviewNode inert previews', () => {
  it('an inert preview is a picture: drawn, but inert and with no Play', async () => {
    renderCard(true);
    const go = await screen.findByText('Go');
    expect(go.closest('.orb-preview-live')?.hasAttribute('inert')).toBe(true);
    expect(screen.queryByTestId('orb-preview-play-toggle')).toBeNull();
  });

  it('control: a canvas without it keeps the live card and its Play', async () => {
    renderCard(false);
    const go = await screen.findByText('Go');
    expect(go.closest('.orb-preview-live')?.hasAttribute('inert')).toBe(false);
    expect(screen.getByTestId('orb-preview-play-toggle')).toBeTruthy();
  });
});
