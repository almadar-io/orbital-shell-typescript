import './helpers/kernel-evaluator.setup.js';
/**
 * `uses lazy` on the node host (EXEC-LOAD-2): registering the program from its file reads no lazy file; the kernel loads it
 * on a dispatch or a heard event, and the host binds the collections the kernel's surface then lists. Twin of the Rust host's
 * `a_booted_program_loads_its_lazy_orbital_from_the_file_beside_it_on_the_first_event`.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { KernelEngine } from '@almadar/shell-runtime';
import type { OrbitalSchema } from '@almadar/core';
import { OrbitalServerRuntime } from '../../src/runtime/OrbitalServerRuntime.js';
import { describeWithMemoryKernel, memoryKernel, nativeMemory } from './helpers/native-memory.js';

function lazyOrbital(): OrbitalSchema {
  return {
    name: 'Late',
    typeContractVersion: 1,
    schemaVersion: 4,
    orbitals: [
      {
        name: 'Late',
        entity: { name: 'Memo', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [
          {
            name: 'Hear',
            linkedEntity: 'Memo',
            stateMachine: {
              states: [{ name: 'idle', isInitial: true }, { name: 'heard' }],
              events: [],
              transitions: [{ from: 'idle', to: 'heard', event: 'HEARD', effects: [] }],
            },
          },
        ],
        pages: [],
      },
    ],
  };
}

function importer(): OrbitalSchema {
  return {
    name: 'App',
    typeContractVersion: 1,
    schemaVersion: 4,
    orbitals: [
      {
        name: 'Main',
        entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [
          {
            name: 'Home',
            linkedEntity: 'Note',
            stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [], transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [] }] },
          },
        ],
        pages: [],
      },
    ],
    lazyPages: [{ path: '/late', name: 'LatePage', orbital: 'Late', orbRef: 'lazy/Late.orb', traits: [{ name: 'Hear', dispatchMode: 'persistedAwaited', embeds: [] }] }],
  };
}

const heardPing = [{ event: 'PING', triggers: 'HEARD', source: { kind: 'any' as const } }];

/** The lazy orbital with a server collection, its trait hearing `PING`. */
function keptLazyOrbital(): OrbitalSchema {
  return {
    ...lazyOrbital(),
    orbitals: [{
      name: 'Late',
      entity: { name: 'Memo', persistence: 'persistent', collection: 'memo_rows', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'Hear',
        linkedEntity: 'Memo',
        listens: heardPing,
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }, { name: 'heard' }],
          events: [],
          transitions: [{ from: 'idle', to: 'heard', event: 'HEARD', effects: [] }],
        },
      }],
      pages: [],
    }],
  };
}

/** The importer whose `GO` emits the `PING` the pending lazy trait hears. */
function pingingImporter(): OrbitalSchema {
  return {
    ...importer(),
    orbitals: [{
      name: 'Main',
      entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'Home',
        linkedEntity: 'Note',
        emits: [{ event: 'PING', scope: 'external' }],
        stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [], transitions: [{ from: 'idle', to: 'idle', event: 'GO', effects: [['emit', 'PING']] }] },
      }],
      pages: [],
    }],
    lazyPages: [{ path: '/late', name: 'LatePage', orbital: 'Late', orbRef: 'lazy/Late.orb', traits: [{ name: 'Hear', dispatchMode: 'persistedAwaited', listens: heardPing, embeds: [] }] }],
  };
}

function files(withLazyFile: boolean, lazy: OrbitalSchema = lazyOrbital(), app: OrbitalSchema = importer()): string {
  const dir = mkdtempSync(join(tmpdir(), 'orbital-node-lazy-'));
  mkdirSync(join(dir, 'lazy'));
  writeFileSync(join(dir, 'app.orb'), JSON.stringify(app));
  if (withLazyFile) writeFileSync(join(dir, 'lazy/Late.orb'), JSON.stringify(lazy));
  return join(dir, 'app.orb');
}

describeWithMemoryKernel('OrbitalServerRuntime — uses lazy', () => {
  it('registers the program without the lazy orbital and serves it on the first request that names it', async () => {
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: await nativeMemory() });
    await rt.registerFromFile(files(true));
    expect(rt.hasOrbital('Late')).toBe(false);
    const response = await rt.processOrbitalEvent('Late', { event: 'HEARD', targetTrait: 'Hear' });
    expect(response.success).toBe(true);
    expect(rt.hasOrbital('Late')).toBe(true);
    expect(rt.listOrbitals()).toEqual(['Late', 'Main']);
    expect(rt.getState('Late', 'Hear')).toBeDefined();
  });

  it('binds the collections the kernel names for the program, and none for a runtime entity', async () => {
    const store = await nativeMemory();
    const bind = vi.spyOn(store, 'bindCollection');
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: store });
    const program = importer();
    delete program.lazyPages;
    program.orbitals[0].auxiliaryEntities = [
      { name: 'Kept', persistence: 'persistent', collection: 'kept_rows', fields: [{ name: 'id', type: 'string' }] },
      { name: 'Scratch', persistence: 'runtime', collection: 'scratch_rows', fields: [{ name: 'id', type: 'string' }] },
      { name: 'Local', persistence: 'persistent', browser: true, collection: 'local_rows', fields: [{ name: 'id', type: 'string' }] },
    ];
    await rt.register(program);
    expect(bind.mock.calls).toEqual([['Kept', 'kept_rows']]);
  });

  it('binds a lazy orbital\'s collection once the request that names it loaded it', async () => {
    const store = await nativeMemory();
    const bind = vi.spyOn(store, 'bindCollection');
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: store });
    await rt.registerFromFile(files(true, keptLazyOrbital()));
    expect(bind.mock.calls).toEqual([]);
    const response = await rt.processOrbitalEvent('Late', { event: 'HEARD', targetTrait: 'Hear' });
    expect(response.success).toBe(true);
    expect(bind.mock.calls).toContainEqual(['Memo', 'memo_rows']);
  });

  it('binds the collection of a lazy orbital the kernel loaded on a heard event', async () => {
    const store = await nativeMemory();
    const bind = vi.spyOn(store, 'bindCollection');
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: store });
    await rt.registerFromFile(files(true, keptLazyOrbital(), pingingImporter()));
    const response = await rt.processOrbitalEvent('Main', { event: 'GO', targetTrait: 'Home' });
    expect(response.success).toBe(true);
    expect(rt.hasOrbital('Late')).toBe(true);
    expect(bind.mock.calls).toContainEqual(['Memo', 'memo_rows']);
  });

  it('control: an orbital no lazy page names is still not found', async () => {
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: await nativeMemory() });
    await rt.registerFromFile(files(true));
    const response = await rt.processOrbitalEvent('Nowhere', { event: 'HEARD', targetTrait: 'Hear' });
    expect(response.success).toBe(false);
    expect(response.error).toBe('ORBITAL_NOT_FOUND 404: Orbital not found: Nowhere');
  });

  it('a lazy file that is missing fails the request that names it, naming the file', async () => {
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: await nativeMemory() });
    await rt.registerFromFile(files(false));
    const response = await rt.processOrbitalEvent('Late', { event: 'HEARD', targetTrait: 'Hear' });
    expect(response.success).toBe(false);
    expect(response.error).toMatch(/lazy orbital `Late` could not be loaded: .*lazy\/Late\.orb/);
  });

  it('registerFromFile opens the kernel on the file text as written', async () => {
    const path = files(true);
    const open = vi.spyOn(KernelEngine, 'openDocument');
    try {
      const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: await nativeMemory() });
      await rt.registerFromFile(path);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open.mock.calls[0]?.[1]).toBe(JSON.stringify(importer()));
    } finally {
      open.mockRestore();
    }
  });

  it('c82_a_dotted_inline_ref_is_not_guessed', async () => {
    const stamped: OrbitalSchema = {
      ...lazyOrbital(),
      resolved: { orb: '0.0.0', typeContractVersion: 2 },
      orbitals: lazyOrbital().orbitals.map((orbital) => ({ ...orbital, traits: [{ ref: 'Modal.traits.ModalRecordModal' }] })),
    };
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: await nativeMemory() });
    await expect(rt.register(stamped)).rejects.toThrow('is still a reference');
  });

  it('control: a program stamped resolved with inline traits registers', async () => {
    const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: await nativeMemory() });
    await rt.register({ ...lazyOrbital(), resolved: { orb: '0.0.0', typeContractVersion: 2 } });
    expect(rt.hasOrbital('Late')).toBe(true);
  });

  it('register of an object opens the kernel from the object', async () => {
    const open = vi.spyOn(KernelEngine, 'openDocument');
    try {
      const rt = new OrbitalServerRuntime({ debug: false, kernel: await memoryKernel(), persistence: await nativeMemory() });
      await rt.register(lazyOrbital());
      expect(open).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });
});
