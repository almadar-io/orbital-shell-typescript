/**
 * A canvas whose cards are pictures (`inertPreviews`) labels a connection by what it means, not by the trigger's
 * pattern type: the `[box]` tag is dropped; a live canvas keeps it.
 */
import { describe, it, expect } from 'vitest';
import type { Edge } from '@xyflow/react';
import { pictureEdges, type EventEdgeData } from '../avl-preview-converter';

const edge: Edge<EventEdgeData> = {
  id: 'e1', source: 'a', target: 'b', type: 'eventFlow',
  data: { event: 'James Chen', triggerPatternType: 'box', triggerLabel: 'James Chen', isCrossOrbital: true },
};

describe('pictureEdges', () => {
  it('drops the trigger pattern type and keeps the rest of the label', () => {
    const [out] = pictureEdges([edge]);
    expect(out?.data?.triggerPatternType).toBeUndefined();
    expect(out?.data?.event).toBe('James Chen');
    expect(out?.data?.isCrossOrbital).toBe(true);
  });

  it('control: an edge with no data passes through unchanged', () => {
    const bare: Edge<EventEdgeData> = { id: 'e2', source: 'a', target: 'b' };
    expect(pictureEdges([bare])).toEqual([bare]);
  });
});
