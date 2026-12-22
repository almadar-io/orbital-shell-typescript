import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { TraitFrame } from '../../components/core/atoms/TraitFrame';
import { UISlotProvider, useUISlots } from '../../providers/UISlotContext';

type Step = { clear: true } | { text: string } | { slotText: string };

function Paint({ trait, steps }: { trait: string; steps: Step[] }): null {
  const slots = useUISlots();
  React.useLayoutEffect(() => {
    slots.updateTraitContent(trait, { pattern: 'typography', props: { content: 'first paint' }, slot: 'main', priority: 0 });
  }, []);
  React.useEffect(() => {
    slots.render({ target: 'main', pattern: 'typography', props: { content: 'the page' }, sourceTrait: 'Page' });
    for (const step of steps) {
      if ('clear' in step) slots.clearBySource('main', trait);
      else if ('slotText' in step) slots.render({ target: 'main', pattern: 'typography', props: { content: step.slotText }, sourceTrait: trait });
      else slots.updateTraitContent(trait, { pattern: 'typography', props: { content: step.text }, slot: 'main', priority: 0 });
    }
  }, []);
  return null;
}

describe('an embedded trait cleared and painted again in one batch', () => {
  it('G-CROSS-1147: keeps the paint that came after the clear', async () => {
    render(
      <UISlotProvider>
        <Paint trait="Detail" steps={[{ clear: true }, { text: 'loading' }, { text: 'the record' }]} />
        <TraitFrame traitName="Detail" />
      </UISlotProvider>,
    );
    expect(await screen.findByText('the record')).toBeTruthy();
  });

  it('control: a clear that comes last leaves the frame empty', async () => {
    render(
      <UISlotProvider>
        <Paint trait="Detail" steps={[{ text: 'the record' }, { clear: true }]} />
        <TraitFrame traitName="Detail" />
      </UISlotProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('the record')).toBeNull();
    expect(screen.queryByText('first paint')).toBeNull();
  });

  it('G-CROSS-1147: keeps the later paint when the trait had once painted the slot itself', async () => {
    render(
      <UISlotProvider>
        <Paint trait="Detail" steps={[{ slotText: 'painted as a slot' }, { clear: true }, { text: 'loading' }, { text: 'the record' }]} />
        <TraitFrame traitName="Detail" />
      </UISlotProvider>,
    );
    expect(await screen.findByText('the record')).toBeTruthy();
  });
});

function Ranked({ first, second }: { first: number; second: number }): null {
  const slots = useUISlots();
  React.useEffect(() => {
    slots.render({ target: 'main', pattern: 'typography', props: { content: 'earlier' }, sourceTrait: 'Detail', priority: first });
    slots.render({ target: 'main', pattern: 'typography', props: { content: 'later' }, sourceTrait: 'Detail', priority: second });
  }, []);
  return null;
}

describe('a later write of one trait', () => {
  it('is painted even when an earlier write carried a higher priority', async () => {
    render(
      <UISlotProvider>
        <Ranked first={5} second={0} />
        <TraitFrame traitName="Detail" />
      </UISlotProvider>,
    );
    expect(await screen.findByText('later')).toBeTruthy();
    expect(screen.queryByText('earlier')).toBeNull();
  });

  it('control: two writes of one priority paint the later one', async () => {
    render(
      <UISlotProvider>
        <Ranked first={0} second={0} />
        <TraitFrame traitName="Detail" />
      </UISlotProvider>,
    );
    expect(await screen.findByText('later')).toBeTruthy();
    expect(screen.queryByText('earlier')).toBeNull();
  });
});
