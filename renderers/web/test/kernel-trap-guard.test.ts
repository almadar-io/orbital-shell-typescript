import { describe, expect, it } from 'vitest';
import { trapGuarded, type PortKernel } from '../src/lib/kernel-port';

const trapping = (): PortKernel => ({
  post: () => { throw new WebAssembly.RuntimeError('unreachable'); },
  run: () => { throw new Error('recursive use of an object detected'); },
  take: () => '[]',
  dispatchStages: () => undefined,
  answerFramed: () => 0,
});

describe('a trapped kernel', () => {
  it('reports the trap once and rethrows each call after it', () => {
    const traps: Error[] = [];
    const kernel = trapGuarded(trapping(), (error) => traps.push(error));
    expect(() => kernel.post('{}')).toThrow('unreachable');
    expect(() => kernel.post('{}')).toThrow('unreachable');
    expect(traps).toHaveLength(1);
  });

  it('control: an ordinary throw is not a trap', () => {
    const traps: Error[] = [];
    const kernel = trapGuarded(trapping(), (error) => traps.push(error));
    expect(() => kernel.run(0)).toThrow('recursive use');
    expect(traps).toEqual([]);
  });

  it('control: a healthy kernel answers through the guard', () => {
    const kernel = trapGuarded(trapping(), () => undefined);
    expect(kernel.take()).toBe('[]');
  });
});
