// G-ORB-308 (owner ruling 2026-10-16: no JS `os/`): the Node host never answers an `os` ask itself; on the wasm engine (the default) every one is `unsupported`, whatever its options. The native engine's `os_host` answers are bridges/node/tests/os.test.mjs.
// The fixture program asks `os/spawn`; an answered ask runs its hook to the 200 branch, an unsupported one to the 500 branch.
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { KernelEngine } from '@almadar/shell-runtime';
import { KernelProgram,resolveProgramFile, type KernelProgramOptions } from '../src/index.js';

const program = fileURLToPath(new URL('./fixtures/late-answer/late-answer.lolo', import.meta.url));
const base: KernelProgramOptions = { languageFrom: fileURLToPath(new URL('..', import.meta.url)), halves: 'whole' };
// The retired `os: true` option, spread in so a caller that still passes it is covered without a typed property.
const retiredOsOption = { os: true };

async function answerWith(options: KernelProgramOptions) {
  const p = await KernelProgram.open(await resolveProgramFile(program, process.cwd()), options);
  try {
    return await p.deliverInbound('cli-echo', { headers: {}, rawBody: '{}' });
  } finally {
    p.close();
  }
}

describe('the Node host and os asks', () => {
  it('answers an os ask unsupported when built with the retired os: true option', async () => {
    expect(await answerWith({ ...base, ...retiredOsOption })).toEqual({ status: 500, body: '{"ok":false}' });
  }, 20_000);

  it('answers an os ask unsupported when built with no os option', async () => {
    expect(await answerWith(base)).toEqual({ status: 500, body: '{"ok":false}' });
  }, 20_000);
});

describe('the Node host and a port it does not have', () => {
  it('c85_a_standalone_program_refuses_an_ask_it_has_no_port_for', async () => {
    const open = vi.spyOn(KernelEngine, 'open');
    try {
      const p = await KernelProgram.open(await resolveProgramFile(program, process.cwd()), base);
      try {
        const ports = open.mock.calls[0]?.[2];
        if (ports === undefined) throw new Error('KernelProgram opened no engine');
        await expect(ports.callService('llm', 'call', undefined)).rejects.toThrow('has no service channel');
        expect(() => ports.programEffect()).toThrow('has no program host channel');
        const lent = ports.servicePorts({ orbital: 'O', trait: 'T' }, undefined, () => {});
        expect(() => lent.inputs()).toThrow('has no input channel');
        expect(() => lent.readableEntities()).toThrow('has no entity read channel');
        await expect(lent.read('E')).rejects.toThrow('has no entity read channel');
        expect(() => ports.deliverLive({ orbital: 'O', trait: 'T', event: 'E' }, {}, undefined)).toThrow('has no live channel');
      } finally {
        p.close();
      }
    } finally {
      open.mockRestore();
    }
  }, 20_000);

  it('control_c85_a_program_with_ports_dispatches', async () => {
    expect(await answerWith(base)).toEqual({ status: 500, body: '{"ok":false}' });
  }, 20_000);
});
