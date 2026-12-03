/**
 * A prop declared as a map of S-expressions (`mapValue: sexpr`, e.g. the form's `relationOptions`) is
 * evaluated by the kernel as written, so an `fn` form inside one of its values stays data; compiling it
 * into a render-prop hands the kernel a function it reads as null.
 */
import { describe, it, expect } from 'vitest';
import { convertFnFormLambdasInProps } from '../fn-form-lambda';

const BY_CLIENT = ['array/filter', '@entity.relationsData.projectId', ['fn', 'o', ['=', '@o.scope', '@entity.formValues.clientId']]];

describe('convertFnFormLambdasInProps', () => {
  it('leaves an fn form inside a declared sexpr map value as data', () => {
    const props = { type: 'form', relationOptions: { projectId: BY_CLIENT } };
    const out = convertFnFormLambdasInProps(props, 'form');
    expect(typeof out).toBe('object');
    if (typeof out !== 'object' || out === null) return;
    expect(out.relationOptions).toEqual({ projectId: BY_CLIENT });
  });

  it('control: a renderItem fn form is still compiled into a render function', () => {
    const props = { type: 'data-list', renderItem: ['fn', 'item', { type: 'typography', content: '@item.name' }] };
    const out = convertFnFormLambdasInProps(props, 'data-list');
    if (typeof out !== 'object' || out === null) throw new Error('props expected');
    expect(typeof out.renderItem).toBe('function');
  });

  it('edge: an fn form nested under a prop with no sexpr declaration is still compiled', () => {
    const props = { type: 'stack', children: [{ type: 'data-list', renderItem: ['fn', 'item', { type: 'typography', content: '@item.name' }] }] };
    const out = convertFnFormLambdasInProps(props, 'stack');
    if (typeof out !== 'object' || out === null) throw new Error('props expected');
    const children = out.children;
    if (!Array.isArray(children)) throw new Error('children expected');
    expect(children[0]).toHaveProperty('renderItem', expect.any(Function));
  });
});
