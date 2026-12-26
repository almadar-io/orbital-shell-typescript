import { describe, expect, it, vi } from 'vitest';
import { openKernel, type KernelOpening } from '../src/hooks/circuit/useCircuitKernel';
import type { KernelInstance, KernelProgram } from '../src/lib/kernel-wire';
import type { ProgramHalves } from '@almadar/shell-runtime/kernel/wire';
import { recordingKernel } from './ui/helpers/recording-kernel';

function fakeModule() {
  const sibling = recordingKernel().kernel;
  const boot = vi.fn((_clientId: string, _halves: ProgramHalves): KernelInstance => sibling);
  const free = vi.fn();
  const openedProgram = vi.fn((): KernelProgram => ({ boot, free }));
  // No kernel offers a hash; this one records a host that still asks for it.
  const openedDigest = vi.fn(() => 'abc123');
  const first = { ...recordingKernel().kernel, openedProgram, openedDigest };
  const construct = vi.fn(function () {
    return first;
  });
  const mod: KernelOpening = { Kernel: construct };
  return { mod, first, sibling, boot, free, openedDigest, construct };
}

describe('openKernel', () => {
  it('a first open does not hash the program', () => {
    const { mod, openedDigest } = fakeModule();
    openKernel(mod, '{"p":1}', 'c1', 'whole');
    expect(openedDigest).not.toHaveBeenCalled();
  });

  it('control: a second open of the same text boots from the opened program', () => {
    const { mod, first, sibling, boot, construct } = fakeModule();
    expect(openKernel(mod, '{"p":1}', 'c1', 'whole')).toBe(first);
    expect(openKernel(mod, '{"p":1}', 'c2', 'split')).toBe(sibling);
    expect(construct).toHaveBeenCalledTimes(1);
    expect(boot).toHaveBeenCalledWith('c2', 'split');
  });

  it('control: a refusal from the opened program is thrown', () => {
    const { mod, boot, construct } = fakeModule();
    openKernel(mod, '{"p":1}', 'c1', 'whole');
    boot.mockImplementationOnce(() => {
      throw new Error('broken program');
    });
    expect(() => openKernel(mod, '{"p":1}', 'c2', 'whole')).toThrow('broken program');
    expect(construct).toHaveBeenCalledTimes(1);
  });

  it('a changed text is opened whole and the earlier program is let go', () => {
    const { mod, boot, free, construct } = fakeModule();
    openKernel(mod, '{"p":1}', 'c1', 'whole');
    openKernel(mod, '{"p":2}', 'c2', 'whole');
    expect(construct).toHaveBeenCalledTimes(2);
    expect(free).toHaveBeenCalledTimes(1);
    expect(boot).not.toHaveBeenCalled();
  });
});
