import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { installKernelEvaluator } from '@almadar/core';
import { Form, type FormSection, type SchemaField } from '../../src/components/core/organisms/Form';
import { ConditionalWrapper } from '../../src/core';
import { EventBusProvider, useEventBus } from '../../src/core';
import { loadTestKernel } from '../../src/test-support/kernel-engine';
import { stubKernelModule } from '../../src/test-support/stub-kernel-module';

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

const fields: SchemaField[] = [
  { name: 'kind', label: 'Kind', type: 'string' },
  { name: 'license', label: 'License number', type: 'string' },
  { name: 'notes', label: 'Notes', type: 'string' },
];

const licenseWhenCommercial = ['=', '@entity.formValues.kind', 'commercial'];

/** The kernel with only `formOutcomes`: every other member throws, so nothing else (a step, a post) can be asked. */
async function countFormCrossings() {
  const kernel = await loadTestKernel();
  const formOutcomes = vi.fn((rules: string, values: string) => kernel.formOutcomes(rules, values));
  installKernelEvaluator(stubKernelModule(kernel.Server, { formOutcomes }));
  return formOutcomes;
}

function BusLog({ seen }: { seen: string[] }): null {
  const bus = useEventBus();
  React.useEffect(() => bus.onAny?.((event) => { seen.push(event.type); }), [bus, seen]);
  return null;
}

afterEach(async () => {
  installKernelEvaluator(await loadTestKernel());
});

describe('Form conditional fields on the kernel evaluator', () => {
  it('shows a conditional field when its condition holds and hides it when it does not', () => {
    wrap(<Form fields={fields} initialData={{ kind: 'commercial' }} conditionalFields={{ license: licenseWhenCommercial }} />);
    expect(screen.getByRole('textbox', { name: /License number/ })).toBeTruthy();
  });

  it('control: the same field is hidden for another value, and an unconditioned field always shows', () => {
    wrap(<Form fields={fields} initialData={{ kind: 'private' }} conditionalFields={{ license: licenseWhenCommercial }} />);
    expect(screen.queryByRole('textbox', { name: /License number/ })).toBeNull();
    expect(screen.getByRole('textbox', { name: /Notes/ })).toBeTruthy();
  });

  it('follows the form values as they change', () => {
    wrap(<Form fields={fields} conditionalFields={{ license: licenseWhenCommercial }} />);
    expect(screen.queryByRole('textbox', { name: /License number/ })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: /Kind/ }), { target: { value: 'commercial' } });
    expect(screen.getByRole('textbox', { name: /License number/ })).toBeTruthy();
  });

  it('decides every conditional field and section of a render in one kernel crossing', async () => {
    const crossings = await countFormCrossings();
    const sections: FormSection[] = [
      { id: 'extra', title: 'Extra', fields: [{ name: 'extra', label: 'Extra field', type: 'string' }], condition: ['=', '@entity.formValues.kind', 'commercial'] },
    ];
    wrap(
      <Form
        fields={fields}
        sections={sections}
        initialData={{ kind: 'commercial' }}
        conditionalFields={{ license: licenseWhenCommercial, notes: ['not', ['=', '@entity.formValues.kind', 'x']] }}
      />,
    );
    expect(crossings).toHaveBeenCalledTimes(1);
    const rules = JSON.parse(crossings.mock.calls[0][0]);
    expect(Object.keys(rules.conditionalFields)).toHaveLength(2);
    expect(rules.sections).toHaveLength(1);
  });

  it('typing asks only formOutcomes, once per change, keeps other typed text and raises no trait event', async () => {
    const crossings = await countFormCrossings();
    const seen: string[] = [];
    wrap(
      <>
        <BusLog seen={seen} />
        <Form fields={fields} conditionalFields={{ license: licenseWhenCommercial }} />
      </>,
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Notes/ }), { target: { value: 'keep me' } });
    crossings.mockClear();
    fireEvent.change(screen.getByRole('textbox', { name: /Kind/ }), { target: { value: 'commercial' } });
    expect(screen.getByRole('textbox', { name: /License number/ })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: /Notes/ }).value).toBe('keep me');
    expect(crossings).toHaveBeenCalledTimes(1);
    expect(JSON.parse(crossings.mock.calls[0][1]).changed).toBe('kind');
    expect(new Set(seen)).toEqual(new Set(['UI:FIELD_CHANGED']));
  });

  it('sends no relation rows to a form that declares no relationOptions', async () => {
    const crossings = await countFormCrossings();
    wrap(
      <Form
        fields={fields}
        conditionalFields={{ license: licenseWhenCommercial }}
        relationsData={{ kind: [{ value: '1', label: 'One' }] }}
        relationsLoading={{ kind: false }}
      />,
    );
    const values = JSON.parse(crossings.mock.calls[0][1]);
    expect(values.relationsData).toBeUndefined();
    expect(values.relationsLoading).toBeUndefined();
  });

  it('control: a form that declares relationOptions sends its relation rows', async () => {
    const crossings = await countFormCrossings();
    wrap(
      <Form
        fields={fields}
        relationOptions={{ kind: '@entity.relationsData.kind' }}
        relationsData={{ kind: [{ value: '1', label: 'One' }] }}
      />,
    );
    const values = JSON.parse(crossings.mock.calls[0][1]);
    expect(values.relationsData).toEqual({ kind: [{ value: '1', label: 'One' }] });
  });

  it('a submit asks the kernel for its payload, once', async () => {
    const crossings = await countFormCrossings();
    wrap(<Form fields={fields} initialData={{ id: '7', kind: 'private' }} />);
    act(() => { fireEvent.submit(document.querySelector('form') as HTMLFormElement); });
    expect(crossings).toHaveBeenCalledTimes(1);
    expect(JSON.parse(crossings.mock.calls[0][0]).fields.map((f: { name: string }) => f.name)).toEqual(['kind', 'license', 'notes']);
    expect(JSON.parse(crossings.mock.calls[0][1]).initialValues).toEqual({ id: '7', kind: 'private' });
  });

  it('control: painting and typing in a form with no rule never crosses into the kernel', async () => {
    const crossings = await countFormCrossings();
    wrap(<Form fields={fields} />);
    fireEvent.change(screen.getByRole('textbox', { name: /Kind/ }), { target: { value: 'commercial' } });
    expect(crossings).not.toHaveBeenCalled();
  });
});

describe('ConditionalWrapper on the kernel evaluator', () => {
  const context = { formValues: { kind: 'commercial' }, globalVariables: { HG: 'DA' } };

  it('hides on a literal false condition, asked of the kernel', async () => {
    const crossings = await countFormCrossings();
    render(
      <ConditionalWrapper condition={false} context={context} fallback={<span>fallback</span>}>
        <span>shown</span>
      </ConditionalWrapper>,
    );
    expect(screen.getByText('fallback')).toBeTruthy();
    expect(screen.queryByText('shown')).toBeNull();
    expect(crossings).toHaveBeenCalledTimes(1);
  });

  it('renders its children when the condition holds', () => {
    render(
      <ConditionalWrapper condition={['=', '@entity.formValues.kind', 'commercial']} context={context}>
        <span>shown</span>
      </ConditionalWrapper>,
    );
    expect(screen.getByText('shown')).toBeTruthy();
  });

  it('control: renders the fallback when it does not, and the children when no condition is given', () => {
    const { rerender } = render(
      <ConditionalWrapper condition={['=', '@entity.globalVariables.HG', 'NE']} context={context} fallback={<span>fallback</span>}>
        <span>shown</span>
      </ConditionalWrapper>,
    );
    expect(screen.getByText('fallback')).toBeTruthy();
    expect(screen.queryByText('shown')).toBeNull();
    act(() => {
      rerender(
        <ConditionalWrapper context={context}>
          <span>shown</span>
        </ConditionalWrapper>,
      );
    });
    expect(screen.getByText('shown')).toBeTruthy();
  });
});
