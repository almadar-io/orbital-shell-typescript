import { describe, it, expect } from 'vitest';
import mapping from '@almadar/core/patterns/component-mapping.json';
import table from '../../../../../patterns.json';

// G-CROSS-1061: the web renderer's pattern table paints every mapped pattern this shell registers, and no client template.
describe('the web pattern table is current against component-mapping', () => {
  it('paints exactly the patterns whose component this shell registers', () => {
    const shellPainted = Object.entries(mapping.mappings).filter(([, entry]) => !('client' in entry)).map(([name]) => name).sort();
    const painted = Object.entries(table.paints).filter(([, paints]) => paints).map(([name]) => name).sort();
    expect(painted).toEqual(shellPainted);
    expect(table.host).toBe('web');
  });
});
