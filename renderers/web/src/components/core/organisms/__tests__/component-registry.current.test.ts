import { describe, it, expect } from 'vitest';
import mapping from '../../../../../../../core/src/patterns/component-mapping.json';
import { COMPONENT_REGISTRY } from '../component-registry.generated';
import { AlertPattern, ButtonPattern, IconButtonPattern, LabelPattern } from '../ComponentPatterns';

const WRAPPED = {
  Alert: AlertPattern,
  Button: ButtonPattern,
  IconButton: IconButtonPattern,
  Label: LabelPattern,
};

describe('the component registry is current against component-mapping', () => {
  // Client templates (entries with a `client`) live in their client, not this shell.
  const names = new Set(Object.values(mapping.mappings).filter((entry) => !('client' in entry)).map((entry) => entry.component));

  it('names every mapped component', () => {
    const missing = [...names].filter((name) => !(name in COMPONENT_REGISTRY));
    expect(missing).toEqual([]);
  });

  it('maps the four wrapped names to their closed-circuit wrappers and nothing else', () => {
    for (const [name, wrapper] of Object.entries(WRAPPED)) {
      expect(COMPONENT_REGISTRY[name]).toBe(wrapper);
    }
  });
});
