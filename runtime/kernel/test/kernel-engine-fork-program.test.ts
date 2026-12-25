import type { FrameDelta } from '@almadar/core/kernel-wire';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { EntityRowSchema, JsonValueSchema, readValidatedProgram, eventPayloadOf, isJsonObject, orbitalInlineEntities, toPayloadValue, type EventPayload, type JsonValue, type OrbitalDefinition, type OrbitalSchema, type QueryCapabilities } from '@almadar/core';
import { KernelEngine } from '../src/kernel/engine.js';
import type { KernelHostPorts } from '../src/kernel/host.js';
import { InFlightCalls } from '../src/effects/in-flight-calls.js';
import { NativeMemoryPersistenceAdapter } from '../src/persistence/native-memory.js';

import { loadRealKernel } from './real-kernel.js';

/** The value a frame delta's ops write to `frame.field`. */
function writtenField(delta: FrameDelta | undefined, frame: string, field: string): JsonValue | undefined {
  let value: JsonValue | undefined;
  for (const op of delta?.ops ?? []) {
    if (op[0] === 'set') value = op[1][frame]?.[field] ?? value;
    if (op[0] === 'put' && op[1] === frame) value = op[2][field];
  }
  return value;
}

function program(name: string, entityName: string, command: string): OrbitalSchema {
  return {
    typeContractVersion: 1,
    name,
    osGrants: { exec: [command] },
    orbitals: [{
      name: `${name}Orbital`,
      entity: {
        name: entityName,
        persistence: 'runtime',
        fields: [{ name: 'id', type: 'string' }],
        ...(name === 'App' ? { create_policy: ['=', ['object/get', '@entity', 'ownerId'], '@user.id'] } : {}),
      },
      auxiliaryEntities: [{ name: `${name}Aux`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }],
      traits: [{
        name: `${name}Trait`,
        linkedEntity: entityName,
        stateMachine: {
          events: [{ key: 'GO', name: 'GO' }],
          states: [{ name: 'idle', isInitial: true }, { name: 'done' }],
          transitions: [{ from: 'idle', to: 'done', event: 'GO', effects: name === 'App' ? [] : [
            ['access-check', { entity: 'Note', action: 'create', row: { ownerId: 'owner' }, identity: '@payload.viewer' }, { emit: { success: 'CHECKED', failure: 'FAILED' } }],
          ] }],
        },
      }],
      pages: name === 'App' ? [] : [{ name: 'Back', path: '', protocol: 'boot', traits: [{ ref: `${name}Trait` }] }],
    }],
  } satisfies OrbitalSchema;
}

function ports(persistence: NativeMemoryPersistenceAdapter): KernelHostPorts {
  return {
    persistence,
    inFlightCalls: new InFlightCalls(),
    callService: async () => null,
    programEffect: () => undefined,
    servicePorts: () => { throw new Error('unexpected service call'); },
    deliverLive: () => undefined,
    deferCallOutcome: () => undefined,
    clockMoved: vi.fn(),
  };
}

const implementations = [
  { name: 'native Node', path: process.env.ALMADAR_KERNEL_NODE },
  { name: 'WASM', path: process.env.ORBITAL_KERNEL_MEMORY_WASM },
];

for (const implementation of implementations) {
  describe.skipIf(!implementation.path)(`KernelEngine.forkProgram (${implementation.name})`, () => {
    it('retains app policy context through child fork/reset and isolates routes and grants', async () => {
      if (!implementation.path) throw new Error('a real kernel module path is required');
      const kernel = loadRealKernel(implementation.path);
      const declared: string[] = [];
      class Persistence extends NativeMemoryPersistenceAdapter {
        override queryCapabilities(entityType: string): QueryCapabilities {
          declared.push(entityType);
          return super.queryCapabilities(entityType);
        }
      }
      const persistence = new Persistence(new kernel.MemoryStore());
      const app = KernelEngine.open(kernel, program('App', 'Note', '/opt/orb-test/parent-only'), ports(persistence), 'whole');
      const child = app.forkProgram(program('Control', 'ControlRow', '/opt/orb-test/child-only'));
      const fork = child.fork();
      try {
        expect(new Set(declared)).toEqual(new Set(['Note', 'AppAux', 'ControlRow', 'ControlAux']));
        for (const current of [child, fork]) {
          expect(current.stateOf('AppTrait')).toBe('');
          expect(current.osAllows(JSON.stringify({ need: 'exec', command: '/opt/orb-test/child-only' }))).toBe(true);
          expect(current.osAllows(JSON.stringify({ need: 'exec', command: '/opt/orb-test/parent-only' }))).toBe(false);
          for (const viewer of [{ id: 'owner' }, { id: 'other' }]) {
            const response = await current.evaluate('ControlOrbital', { event: 'GO', targetTrait: 'ControlTrait', payload: { viewer } }, { orbital: 'ControlOrbital' });
            expect(response.emittedEvents.find((event) => event.event === 'CHECKED')?.payload).toEqual({ allowed: viewer.id === 'owner' });
            expect(current.stateOf('ControlTrait')).toBe('done');
            current.reset();
            expect(current.stateOf('ControlTrait')).toBe('idle');
            expect(current.osAllows(JSON.stringify({ need: 'exec', command: '/opt/orb-test/child-only' }))).toBe(true);
            expect(current.osAllows(JSON.stringify({ need: 'exec', command: '/opt/orb-test/parent-only' }))).toBe(false);
          }
        }
        expect(app.stateOf('AppTrait')).toBe('idle');
        expect(app.stateOf('ControlTrait')).toBe('');
        expect(app.osAllows(JSON.stringify({ need: 'exec', command: '/opt/orb-test/parent-only' }))).toBe(true);
      } finally {
        fork.dispose();
        child.dispose();
        app.dispose();
      }
    });
    it.skipIf(!process.env.ORBITAL_STD_MOCK_SEED)('runs the real std dataset program with shared policies and locale instances', async () => {
      if (!implementation.path || !process.env.ORBITAL_STD_MOCK_SEED) throw new Error('real kernel and resolved std seed program paths are required');
      const kernel = loadRealKernel(implementation.path);
      const seedProgram = readValidatedProgram(readFileSync(process.env.ORBITAL_STD_MOCK_SEED, 'utf8'));
      const appProgram = { typeContractVersion: 1, name: 'SeededApp', orbitals: [{
        name: 'Main',
        entity: { name: 'User', collection: 'users', persistence: 'persistent', identity: true,
          fields: [{ name: 'id', type: 'string', required: true }], instances: [{ id: 'viewer' }] },
        auxiliaryEntities: [{ name: 'Task', collection: 'tasks', persistence: 'persistent',
          fields: [{ name: 'id', type: 'string', required: true }, { name: 'title', type: 'string', required: true },
            { name: 'ownerId', type: 'relation', relation: { entity: 'User', cardinality: 'many-to-one' } }],
          create_policy: ['=', ['object/get', '@entity', 'ownerId'], '@user.id'],
          read_policy: ['=', ['object/get', '@entity', 'ownerId'], '@user.id'],
        }, { name: 'LocalNote', collection: 'notes', persistence: 'persistent', browser: true,
          fields: [{ name: 'id', type: 'string', required: true }, { name: 'title', type: 'string', required: true }],
          instances: [{ id: 'default', title: 'Default' }],
          localeInstances: { ar: [{ id: 'arabic', title: 'عربي' }], empty: [] },
        }], traits: [], pages: [],
      }] } satisfies OrbitalSchema;
      const persistence = new NativeMemoryPersistenceAdapter(new kernel.MemoryStore());
      persistence.bindCollection('User', 'users');
      persistence.bindCollection('Task', 'tasks');
      const app = KernelEngine.open(kernel, appProgram, ports(persistence), 'whole');
      const seed = app.forkProgram(seedProgram);
      try {
        for (const [locale, expectedId] of [[undefined, 'default'], ['ar', 'arabic'], ['empty', undefined]]) {
          const payload = eventPayloadOf(toPayloadValue({
            program: appProgram, count: 1, seed: 42, nowMs: 1780272000000, viewerId: 'viewer',
            ownerPairs: [{ entity: 'Task', column: 'ownerId' }], ...(locale === undefined ? {} : { locale }),
          }));
          const response = await seed.evaluate('MockSeedOrbital', { event: 'DATASET_INPUT', targetTrait: 'MockSeed', payload }, { orbital: 'MockSeedOrbital', user: { id: 'viewer' } });
          expect(response.success).toBe(true);
          expect(response.emittedEvents.filter((event) => ['DATASET_FAILED', 'DS_OWNS_ENV', 'DS_OWNS_ENV_FAILED'].includes(event.event))).toEqual([]);
          const dataset = JsonValueSchema.parse(response.emittedEvents.find((event) => event.event === 'DATASET_DONE')?.payload);
          if (!isJsonObject(dataset) || !isJsonObject(dataset.stores)) throw new Error('std seed must return dataset stores');
          const tasks = EntityRowSchema.array().parse(dataset.stores.tasks);
          expect(tasks).toHaveLength(1);
          if (expectedId === undefined) expect(dataset.stores).not.toHaveProperty('notes');
          else expect(EntityRowSchema.array().parse(dataset.stores.notes).map((row) => row.id)).toEqual([expectedId]);
          for (const row of tasks) expect(row.ownerId).toBe('viewer');
          const users = EntityRowSchema.array().parse(dataset.stores.users);
          expect(users[0]?.id).toBe('viewer');
          for (const row of tasks) await persistence.writeWhere({ kind: 'upsert', entityType: 'Task', data: row });
          const taskId = tasks[0]?.id;
          if (taskId === undefined) throw new Error('std seed must assign task id');
          const reference = { entityType: 'Task', ids: [taskId], total: 1, query: {} };
          expect((await app.resolveRows(reference, { orbital: 'Main' })).rows).toEqual([]);
          seed.reset();
          persistence.clear();
        }
        for (const identityCollection of ['user', 'users']) {
          const scalarAppProgram = { typeContractVersion: 1, name: 'ScalarIdentityContext', orbitals: [{
            name: 'IdentityRows', entity: { name: 'User', identity: true, collection: identityCollection, fields: [{ name: 'id', type: 'string', required: true }] },
            auxiliaryEntities: [{ name: 'Task', collection: 'tasks', fields: [{ name: 'id', type: 'string', required: true }, { name: 'ownerId', type: 'relation', relation: { entity: 'User', cardinality: 'one' } }] }], traits: [], pages: [],
          }] } satisfies OrbitalSchema;
          const scalarApp = KernelEngine.open(kernel, scalarAppProgram, ports(persistence), 'whole');
          const scalarSeed = scalarApp.forkProgram(seedProgram);
          try {
            for (const control of [{ id: '007', refuses: false }, { id: [1], refuses: true }] satisfies { id: JsonValue; refuses: boolean }[]) {
              const input: JsonValue = { orbitals: [
                { entity: { name: 'User', identity: true, collection: identityCollection, fields: [{ name: 'id', type: 'string', required: true }], instances: [{ id: control.id }] } },
                { entity: { name: 'Task', collection: 'tasks', fields: [{ name: 'id', type: 'string', required: true }, { name: 'ownerId', type: 'relation', relation: { entity: 'User', cardinality: 'one' } }] } },
              ] };
              const payload = eventPayloadOf({ program: input, count: 1, seed: 1, nowMs: 0, viewerId: 'viewer', ownerPairs: [{ entity: 'Task', column: 'ownerId' }] });
              const response = await scalarSeed.evaluate('MockSeedOrbital', { event: 'DATASET_INPUT', targetTrait: 'MockSeed', payload }, { orbital: 'MockSeedOrbital', user: { id: 'viewer' } });
              expect(response.success).toBe(true);
              expect(response.rejections ?? [], JSON.stringify({ host: implementation.name, identityCollection, control, events: response.emittedEvents, entity: response.frames }, null, 2)).toEqual([]);
              if (control.refuses) {
                expect(response.emittedEvents.filter((event) => event.event === 'DATASET_FAILED').map((event) => event.payload)).toEqual([{ error: 'Type mismatch: expected string | number | boolean | date | datetime, got array' }]);
                expect(response.emittedEvents.filter((event) => event.event === 'DATASET_DONE')).toEqual([]);
                const resumed = await scalarSeed.evaluate('MockSeedOrbital', { event: 'DS_STORE', targetTrait: 'MockSeed', payload: { at: 0 } }, { orbital: 'MockSeedOrbital' });
                expect(resumed.emittedEvents.filter((event) => event.event === 'DATASET_DONE')).toEqual([]);
              } else {
                expect(response.emittedEvents.filter((event) => event.event === 'DATASET_FAILED')).toEqual([]);
                const dataset = JsonValueSchema.parse(response.emittedEvents.find((event) => event.event === 'DATASET_DONE')?.payload);
                if (!isJsonObject(dataset) || !isJsonObject(dataset.stores)) throw new Error('std seed must return dataset stores');
                expect(EntityRowSchema.array().parse(dataset.stores[identityCollection])[0]?.id).toBe('007');
              }
              scalarSeed.reset();
            }
            const recovered = await scalarSeed.evaluate('MockSeedOrbital', { event: 'DATASET_INPUT', targetTrait: 'MockSeed', payload: eventPayloadOf({ program: { orbitals: [] }, count: 0, seed: 1, nowMs: 0, viewerId: '', ownerPairs: [] }) }, { orbital: 'MockSeedOrbital' });
            expect(recovered.emittedEvents.filter((event) => event.event === 'DATASET_DONE')).toHaveLength(1);
            expect(recovered.emittedEvents.filter((event) => event.event === 'DATASET_FAILED')).toEqual([]);
            console.info(`seed:scalar-refusal passed (${implementation.name}, ${identityCollection}): scalar identity preserved, consumed compound identity fails terminally, reset recovers`);
          } finally {
            scalarSeed.dispose();
            scalarApp.dispose();
          }
        }
      } finally {
        seed.dispose();
        app.dispose();
      }
    });
  });
}

for (const implementation of implementations) {
  it.skipIf(!implementation.path || !process.env.ORBITAL_STD_MOCK_SEED)(`refuses a consumed compound identity in a fresh kernel (${implementation.name})`, async () => {
    if (!implementation.path || !process.env.ORBITAL_STD_MOCK_SEED) throw new Error('real kernel and resolved std seed program paths are required');
    const kernel = loadRealKernel(implementation.path);
    const seedProgram = readValidatedProgram(readFileSync(process.env.ORBITAL_STD_MOCK_SEED, 'utf8'));
    const input: JsonValue = { orbitals: [
      { entity: { name: 'User', identity: true, collection: 'user', fields: [{ name: 'id', type: 'string', required: true }], instances: [{ id: [1] }] } },
      { entity: { name: 'Task', collection: 'tasks', fields: [{ name: 'id', type: 'string', required: true }, { name: 'ownerId', type: 'relation', relation: { entity: 'User', cardinality: 'one' } }] } },
    ] };
    const appProgram = { typeContractVersion: 1, name: 'FreshIdentityContext', orbitals: [{
      name: 'IdentityRows', entity: { name: 'User', identity: true, collection: 'user', fields: [{ name: 'id', type: 'string', required: true }] },
      auxiliaryEntities: [{ name: 'Task', collection: 'tasks', fields: [{ name: 'id', type: 'string', required: true }, { name: 'ownerId', type: 'relation', relation: { entity: 'User', cardinality: 'one' } }] }], traits: [], pages: [],
    }] } satisfies OrbitalSchema;
    const persistence = new NativeMemoryPersistenceAdapter(new kernel.MemoryStore());
    const app = KernelEngine.open(kernel, appProgram, ports(persistence), 'whole');
    const seed = app.forkProgram(seedProgram);
    try {
      const payload = eventPayloadOf({ program: input, count: 1, seed: 1, nowMs: 0, viewerId: 'viewer', ownerPairs: [{ entity: 'Task', column: 'ownerId' }] });
      const response = await seed.evaluate('MockSeedOrbital', { event: 'DATASET_INPUT', targetTrait: 'MockSeed', payload }, { orbital: 'MockSeedOrbital', user: { id: 'viewer' } });
      expect(response.rejections ?? [], JSON.stringify({ host: implementation.name, payload, events: response.emittedEvents, entity: response.frames }, null, 2)).toEqual([]);
      expect(response.emittedEvents.filter((event) => event.event === 'DATASET_FAILED').map((event) => event.payload)).toEqual([{ error: 'Type mismatch: expected string | number | boolean | date | datetime, got array' }]);
      expect(response.emittedEvents.filter((event) => event.event === 'DATASET_DONE')).toEqual([]);
      console.info(`seed:fresh-compound passed (${implementation.name}): no prior scalar input or reset`);
    } finally {
      seed.dispose();
      app.dispose();
    }
  });
}

for (const implementation of implementations) {
  it.skipIf(!implementation.path || !process.env.ORBITAL_STD_DEPLOYMENT_REGISTRY)(`runs the canonical deployment registry against real storage (${implementation.name})`, async () => {
    if (!implementation.path || !process.env.ORBITAL_STD_DEPLOYMENT_REGISTRY) throw new Error('real kernel and resolved std deployment program paths are required');
    const kernel = loadRealKernel(implementation.path);
    const schema = readValidatedProgram(readFileSync(process.env.ORBITAL_STD_DEPLOYMENT_REGISTRY, 'utf8'));
    const persistence = new NativeMemoryPersistenceAdapter(new kernel.MemoryStore());
    for (const entity of schema.orbitals.flatMap(orbitalInlineEntities)) {
      if (entity.collection !== undefined) persistence.bindCollection(entity.name, entity.collection);
    }
    const engine = KernelEngine.open(kernel, schema, ports(persistence), 'whole');
    async function dispatch(event: string, payload: EventPayload, answer: string): Promise<EventPayload | undefined> {
      const response = await engine.evaluate('DeploymentRegistryOrbital', { event, targetTrait: 'DeploymentRegistrar', payload }, { orbital: 'DeploymentRegistryOrbital' });
      expect(response.success).toBe(true);
      expect(response.transitioned).toBe(true);
      const emitted = response.emittedEvents.find((item) => item.event === answer);
      expect(emitted, `expected ${answer} after ${event}`).toBeDefined();
      return emitted?.payload;
    }
    try {
      expect(await dispatch('RESOLVE', { artifact: 'app' }, 'RESOLVED')).toMatchObject({ artifact: 'app', found: false });
      for (const [activates, commit, version] of [[true, 'one', 1], [false, 'two', 2], [true, 'three', 3]] satisfies [boolean, string, number][]) {
        expect(await dispatch('DEPLOY', { artifact: 'app', activates, details: { commit } }, 'DEPLOYED')).toEqual({ artifact: 'app', version });
        expect(await persistence.getById('Deployment', `app#${version}`)).toMatchObject({ artifact: 'app', version, activates, details: { commit } });
        expect(await persistence.getById('DeploymentCounter', 'app')).toMatchObject({ last: version });
        expect(await persistence.getById('ActiveDeployment', 'app')).toMatchObject({ version: activates ? version : 1 });
      }
      console.info('deployment:persist passed: atomic counter/history/active rows, inactive export preserves active pointer');
      await dispatch('DEPLOY', { artifact: 'other', activates: true, details: { commit: 'other' } }, 'DEPLOYED');
      expect(await dispatch('RESOLVE', { artifact: 'app' }, 'RESOLVED')).toMatchObject({ artifact: 'app', found: true, version: 3, details: { commit: 'three' } });
      console.info('deployment:resolve passed: actual stored active pointer and details');
      const history = await dispatch('HISTORY', { artifact: 'app' }, 'HISTORY_ANSWERED');
      const deployments = EntityRowSchema.array().parse(history?.deployments);
      expect(deployments.map((row) => row.version)).toEqual([1, 2, 3]);
      expect(deployments.map((row) => row.artifact)).toEqual(['app', 'app', 'app']);
      console.info('deployment:history passed: scoped ordered versions exclude other artifact');
      expect(await dispatch('ROLLBACK', { artifact: 'app', version: 1 }, 'ROLLED_BACK')).toEqual({ artifact: 'app', version: 1 });
      expect(await persistence.getById('ActiveDeployment', 'app')).toMatchObject({ version: 1, details: { commit: 'one' } });
      expect(await dispatch('ROLLBACK', { artifact: 'app', version: 2 }, 'ROLLBACK_FAILED')).toMatchObject({ code: 'not-activatable' });
      expect(await dispatch('ROLLBACK', { artifact: 'app', version: 99 }, 'ROLLBACK_FAILED')).toMatchObject({ code: 'not-recorded' });
      expect(await persistence.getById('ActiveDeployment', 'app')).toMatchObject({ version: 1 });
      expect(await persistence.getById('DeploymentCounter', 'app')).toMatchObject({ last: 3 });
      console.info('deployment:rollback passed: serving version restored; inactive/missing controls preserve active and history');
      await dispatch('WITHDRAW', { artifact: 'app' }, 'WITHDRAWN');
      expect(await persistence.getById('ActiveDeployment', 'app')).toBeNull();
      expect(await dispatch('RESOLVE', { artifact: 'app' }, 'RESOLVED')).toMatchObject({ found: false });
      expect(await dispatch('DEPLOY', { artifact: 'app', activates: true, details: { commit: 'four' } }, 'DEPLOYED')).toMatchObject({ version: 4 });
      expect(await persistence.getById('DeploymentCounter', 'app')).toMatchObject({ last: 4 });
      console.info('deployment:withdraw passed: history survives and next deployment remains monotonic');
      expect(await persistence.writeWhere({ kind: 'create', entityType: 'Deployment', data: { id: 'contended#1', artifact: 'contended', version: 1, activates: false, details: {} } })).toMatchObject({ kind: 'created' });
      expect(await dispatch('DEPLOY', { artifact: 'contended', activates: true, details: { commit: 'blocked' } }, 'DEPLOY_FAILED')).toMatchObject({ code: 'contended' });
      expect(await persistence.getById('DeploymentCounter', 'contended')).toBeNull();
      expect(await persistence.getById('ActiveDeployment', 'contended')).toBeNull();
      expect(await persistence.getById('Deployment', 'contended#1')).toMatchObject({ activates: false });
      console.info('deployment:atomic-failure passed: real duplicate exhausts retries with no partial counter/active writes');
    } finally {
      engine.dispose();
    }
  });

  it.skipIf(!implementation.path || !process.env.ORBITAL_DECLARED_FOLD_PROBE)(`runs compiler-resolved guarded recursive fold (${implementation.name})`, async () => {
    if (!implementation.path || !process.env.ORBITAL_DECLARED_FOLD_PROBE) throw new Error('real kernel and resolved compiler fold fixture paths are required');
    const kernel = loadRealKernel(implementation.path);
    const schema = readValidatedProgram(readFileSync(process.env.ORBITAL_DECLARED_FOLD_PROBE, 'utf8'));
    const persistence = new NativeMemoryPersistenceAdapter(new kernel.MemoryStore());
    const engine = KernelEngine.open(kernel, schema, ports(persistence), 'whole');
    const controls: { value: JsonValue; expected: number }[] = [
      { value: ['one', 2, true], expected: 3 },
      { value: [[1, 'x'], false], expected: 2 },
      { value: 'one', expected: 0 },
      { value: { a: [1, 'x'] }, expected: 0 },
    ];
    try {
      for (const { value, expected } of controls) {
        const response = await engine.evaluate('Probe', { event: 'ASK', targetTrait: 'Run', payload: eventPayloadOf({ value }) }, { orbital: 'Probe' });
        expect(response.success).toBe(true);
        expect(response.transitioned).toBe(true);
        expect(writtenField(response.frames, 'Run', 'out')).toBe(expected);
      }
      console.info(`compiler:declared-fold passed (${implementation.name}): mixed/nested arrays and scalar/map controls through compiled typed wrappers`);
    } finally {
      engine.dispose();
    }
  });
}

function grantedOrbital(name: string, osGrants?: { exec: string[] }): OrbitalDefinition {
  return {
    name,
    ...(osGrants !== undefined ? { osGrants } : {}),
    entity: { name: `${name}Row`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: `${name}Trait`,
      linkedEntity: `${name}Row`,
      stateMachine: { events: [{ key: 'GO', name: 'GO' }], states: [{ name: 'idle', isInitial: true }], transitions: [] },
    }],
    pages: [],
  };
}

for (const implementation of implementations) {
  describe.skipIf(!implementation.path)(`KernelEngine.osAllows per orbital (${implementation.name})`, () => {
    const git = JSON.stringify({ need: 'exec', command: '/usr/bin/git' });
    const open = (extra: object) => {
      if (!implementation.path) throw new Error('a real kernel module path is required');
      const kernel = loadRealKernel(implementation.path);
      const schema = { typeContractVersion: 1, name: 'Grants', ...extra, orbitals: [grantedOrbital('A', { exec: ['/usr/bin/git'] }), grantedOrbital('B')] } satisfies OrbitalSchema;
      return KernelEngine.open(kernel, schema, ports(new NativeMemoryPersistenceAdapter(new kernel.MemoryStore())), 'whole');
    };

    it('answers the granted orbital, refuses a sibling and an unnamed caller (twin of the Rust os_grants_per_orbital tests)', () => {
      const engine = open({});
      try {
        expect(engine.osAllows(git, 'A')).toBe(true);
        expect(engine.osAllows(git, 'B')).toBe(false);
        expect(engine.osAllows(git)).toBe(false);
      } finally {
        engine.dispose();
      }
    });

    it('control: an app-level grant answers every orbital', () => {
      const engine = open({ osGrants: { exec: ['/usr/bin/git'] } });
      try {
        expect(engine.osAllows(git, 'A')).toBe(true);
        expect(engine.osAllows(git, 'B')).toBe(true);
        expect(engine.osAllows(git)).toBe(true);
      } finally {
        engine.dispose();
      }
    });
  });
}

const keyedSelfDispatch = {
  name: 'own',
  typeContractVersion: 1,
  orbitals: [{
    name: 'Desk',
    entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [
      { name: 'Asker', linkedEntity: 'Note', stateMachine: { states: [{ name: 'idle', isInitial: true }], transitions: [
        { from: 'idle', to: 'idle', event: 'GO', effects: [['program/dispatch', 'Desk.Target.HIT', {}, { key: 'k1', emit: { success: 'DONE', failure: 'REFUSED' } }]] },
        { from: 'idle', to: 'idle', event: 'DONE' },
        { from: 'idle', to: 'idle', event: 'REFUSED' },
      ] } },
      { name: 'Target', linkedEntity: 'Note', stateMachine: {
        states: [{ name: 'idle', isInitial: true }, { name: 'asking' }, { name: 'done' }],
        events: [{ key: 'HIT', input: true }],
        transitions: [
          { from: 'idle', to: 'asking', event: 'HIT', effects: [['random-bytes', 2, { emit: { success: 'OK', failure: 'BAD' } }]] },
          { from: 'asking', to: 'done', event: 'OK' },
          { from: 'asking', to: 'idle', event: 'BAD' },
        ],
      } },
    ],
    pages: [{ name: 'Back', path: '', protocol: 'boot', traits: [{ ref: 'Asker' }, { ref: 'Target' }] }],
  }],
};

for (const implementation of implementations) {
  describe.skipIf(!implementation.path)(`KernelEngine answers an Await it did not start (${implementation.name})`, () => {
    it('answers the host ask of a keyed self dispatch target and resumes it', async () => {
      if (!implementation.path) throw new Error('a real kernel module path is required');
      const kernel = loadRealKernel(implementation.path);
      let answered = (): void => {};
      const resumed = new Promise<void>((resolve) => { answered = resolve; });
      const engine = KernelEngine.openDocument(kernel, JSON.stringify(keyedSelfDispatch), {
        ...ports(new NativeMemoryPersistenceAdapter(new kernel.MemoryStore())),
        // The kernel's own wake tells the host to re-read the next wake too, before the flight is answered.
        clockMoved: () => { if (engine.stateOf('Target') === 'done') answered(); },
      }, 'whole');
      try {
        await engine.evaluate('Desk', { event: 'GO', targetTrait: 'Asker' }, { orbital: 'Desk' });
        await resumed;
        expect(engine.stateOf('Target')).toBe('done');
      } finally {
        engine.dispose();
      }
    });

    it('asks its host to re-read the next wake after the drain a kernel wake started', async () => {
      if (!implementation.path) throw new Error('a real kernel module path is required');
      const real = loadRealKernel(implementation.path);
      let wake: (() => void) | undefined;
      const Server = class extends real.Server {
        override onReady(told: () => void): void {
          wake = told;
          super.onReady(told);
        }
      };
      const clockMoved = vi.fn();
      const engine = KernelEngine.openDocument({ ...real, Server }, JSON.stringify(keyedSelfDispatch), {
        ...ports(new NativeMemoryPersistenceAdapter(new real.MemoryStore())),
        clockMoved,
      }, 'whole');
      try {
        if (wake === undefined) throw new Error('the engine registered no wake');
        wake();
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
        expect(clockMoved).toHaveBeenCalledTimes(1);
      } finally {
        engine.dispose();
      }
    });
  });
}
