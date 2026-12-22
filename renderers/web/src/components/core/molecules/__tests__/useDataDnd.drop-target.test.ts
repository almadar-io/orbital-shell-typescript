/**
 * A drop zone can declare what it stands for (`dropTarget`, e.g. a person and a day in a weekly plan), and a
 * cross-container drop hands it back on the drop event as `target`, so a trait reads the cell it landed in
 * instead of decoding a group name (Project Friday workload: tasks dragged between people and days).
 */
import { describe, it, expect } from 'vitest';
import { crossDropPayload } from '../useDataDnd';

describe('cross-container drop payload', () => {
  it('carries the target zone\'s declared drop target', () => {
    const payload = crossDropPayload('t1', 'mon-ana', { group: 'tue-bor', dropTarget: { assignee: 'bor', dueDate: '2026-12-01' } }, undefined);
    expect(payload).toEqual({ id: 't1', sourceGroup: 'mon-ana', targetGroup: 'tue-bor', target: { assignee: 'bor', dueDate: '2026-12-01' } });
    expect(payload).not.toHaveProperty('overId');
  });

  it('control: a zone that declares none sends the plain fact', () => {
    const payload = crossDropPayload('t1', 'todo', { group: 'done' }, 't2');
    expect(payload).toEqual({ id: 't1', sourceGroup: 'todo', targetGroup: 'done', overId: 't2' });
  });
});
