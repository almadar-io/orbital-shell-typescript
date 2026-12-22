import { describe, expect, it } from 'vitest';
import { readDraggablePayload } from '../../hooks/useDraggable';
import { readSlotItem } from '../../components/game/molecules/TraitSlot';
import { parseMarkdownWithCodeBlocks } from '../parseContentSegments';
import { readValidatedProgramValue } from '@almadar/core';

describe('parsed documents are checked for their shape', () => {
  it('reads a program and refuses other JSON', () => {
    expect(readValidatedProgramValue({ name: 'App', orbitals: [] }).name).toBe('App');
    expect(() => readValidatedProgramValue({ orbitals: [] })).toThrow('not a program');
    expect(() => readValidatedProgramValue(5)).toThrow('not a program');
  });

  it('shows a bare state machine as a program and other JSON as code', () => {
    const machine = parseMarkdownWithCodeBlocks('```json\n{"states":[],"transitions":[]}\n```');
    expect(machine[0]).toMatchObject({ type: 'orbital', schema: { name: 'inline' } });
    expect(parseMarkdownWithCodeBlocks('```json\n{"orbitals":[1]}\n```')[0].type).toBe('code');
  });

  it('reads a drag payload and refuses an unknown kind', () => {
    expect(readDraggablePayload({ kind: 'pattern', data: { id: 'a' } })).toEqual({ kind: 'pattern', data: { id: 'a' } });
    expect(() => readDraggablePayload({ kind: 'other', data: {} })).toThrow('drag payload');
  });

  it('reads a slot item and refuses a broken state machine', () => {
    const item = { id: 'a', name: 'Jump', category: 'move' };
    expect(readSlotItem(item)).toEqual(item);
    expect(() => readSlotItem({ ...item, stateMachine: { name: 'm' } })).toThrow('state machine');
    expect(() => readSlotItem({ id: 'a' })).toThrow('slot item');
  });
});
