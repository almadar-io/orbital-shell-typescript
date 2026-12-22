import { afterEach, describe, expect, it, vi } from 'vitest';
import { openKernel, type KernelOpening } from '../src/hooks/circuit/useCircuitKernel';

interface Opened {
  openedDigest(): string;
}

function fakeModule() {
  const opened: Opened = { openedDigest: () => 'abc123' };
  const fromHeld = vi.fn((_digest: string, _clientId: string): Opened | undefined => opened);
  const programDigest = vi.fn(() => 'unused');
  const construct = vi.fn();
  class Kernel {
    constructor(bytes: Uint8Array, clientId: string) {
      construct(bytes, clientId);
    }
    openedDigest() {
      return 'abc123';
    }
    static fromHeld = fromHeld;
    static programDigest = programDigest;
    static holdsProgram = (digest: string) => digest === 'abc123';
  }
  const mod: KernelOpening<Opened> = { Kernel };
  return { mod, fromHeld, programDigest, construct };
}

describe('openKernel records the opened program from the kernel itself', () => {
  afterEach(() => vi.useRealTimers());

  it('a second open of the same text names the held program with no timer flush', () => {
    vi.useFakeTimers();
    const { mod, fromHeld, programDigest, construct } = fakeModule();
    openKernel(mod, '{"p":1}', 'c1');
    openKernel(mod, '{"p":1}', 'c2');
    expect(construct).toHaveBeenCalledTimes(1);
    expect(fromHeld).toHaveBeenCalledWith('abc123', 'c2');
    expect(programDigest).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a_program_not_held_opens_with_the_whole_program', () => {
    const { mod, fromHeld, construct } = fakeModule();
    openKernel(mod, '{"p":1}', 'c1');
    fromHeld.mockReturnValueOnce(undefined);
    openKernel(mod, '{"p":1}', 'c2');
    expect(construct).toHaveBeenCalledTimes(2);
  });

  it('control: any other refusal of a held program is thrown', () => {
    const { mod, fromHeld, construct } = fakeModule();
    openKernel(mod, '{"p":1}', 'c1');
    fromHeld.mockImplementationOnce(() => {
      throw new Error('broken program');
    });
    expect(() => openKernel(mod, '{"p":1}', 'c2')).toThrow('broken program');
    expect(construct).toHaveBeenCalledTimes(1);
  });

  it('control: a changed program text is opened whole', () => {
    const { mod, fromHeld, construct } = fakeModule();
    openKernel(mod, '{"p":1}', 'c1');
    openKernel(mod, '{"p":2}', 'c2');
    expect(construct).toHaveBeenCalledTimes(2);
    expect(fromHeld).not.toHaveBeenCalled();
  });
});
