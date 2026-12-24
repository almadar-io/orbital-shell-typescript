import './helpers/kernel-evaluator.setup.js';
// The outside-client input channel: only declared external inputs pass, as the session's identity (a request never names its viewer),
// through the same dispatch a click uses (guards, policies). The app's own event channel is unchanged.
import { describe, it, expect, vi } from 'vitest';
import { OrbitalServerRuntime } from '../../src/runtime/OrbitalServerRuntime.js';
import { describeWithMemoryKernel, memoryKernel, nativeMemory } from './helpers/native-memory.js';
import type { OrbitalSchema, SExpr } from '@almadar/core';

const MEMBERS_ONLY: SExpr = ['=', '@user.role', 'member'];

function schema(): OrbitalSchema {
  return {
    name: 'external-input-app',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [
      {
        name: 'TaskOrbital',
        pages: [{ name: 'Tasks', path: '/', traits: [{ ref: 'TaskPersistor' }] }],
        entity: {
          name: 'Task',
          persistence: 'persistent',
          create_policy: MEMBERS_ONLY,
          fields: [
            { name: 'id', type: 'string', primaryKey: true },
            { name: 'title', type: 'string' },
            { name: 'ownerId', type: 'string' },
          ],
        },
        traits: [
          {
            name: 'TaskPersistor',
            linkedEntity: 'Task',
            stateMachine: {
              states: [{ name: 'idle', isInitial: true }],
              events: [
                { key: 'DO_CREATE', name: 'Do create', input: true, payloadSchema: [{ name: 'title', type: 'string', required: true }] },
                { key: 'SAVE', name: 'Save' },
              ],
              transitions: [
                {
                  from: 'idle', to: 'idle', event: 'DO_CREATE',
                  effects: [['persist', 'create', 'Task', { title: '@payload.title', ownerId: '@user.id' }]],
                },
                {
                  from: 'idle', to: 'idle', event: 'SAVE',
                  effects: [['persist', 'create', 'Task', { title: '@payload.title', ownerId: '@user.id' }]],
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

const ALICE = { id: 'alice', role: 'member' };

async function setup() {
  const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
  await runtime.register(schema());
  return runtime;
}

describeWithMemoryKernel('OrbitalServerRuntime.dispatchExternalInput', () => {
  it('applies the entity policy to the session identity, never to a user the request names', async () => {
    const runtime = await setup();
    const res = await runtime.dispatchExternalInput('TaskOrbital', {
      targetTrait: 'TaskPersistor', event: 'DO_CREATE', payload: { title: 'Nope' }, user: ALICE,
    });
    expect(res.effectResults?.some((r) => r.denied === true)).toBe(true);
    expect(await runtime.persistence.list('Task')).toEqual([]);
  });

  it('control: the same input with no named user meets the same policy', async () => {
    const runtime = await setup();
    const res = await runtime.dispatchExternalInput('TaskOrbital', {
      targetTrait: 'TaskPersistor', event: 'DO_CREATE', payload: { title: 'Nope' },
    });
    expect(res.effectResults?.some((r) => r.denied === true)).toBe(true);
    expect(await runtime.persistence.list('Task')).toEqual([]);
  });

  it('refuses an event that is not a declared input, with a structured reason', async () => {
    const runtime = await setup();
    const res = await runtime.dispatchExternalInput('TaskOrbital', {
      targetTrait: 'TaskPersistor', event: 'SAVE', payload: { title: 'x' },
    });
    expect(res.success).toBe(false);
    expect(res.transitioned).toBe(false);
    expect(res.rejections).toEqual([{ code: 'not-an-external-input', trait: 'TaskPersistor', event: 'SAVE' }]);
    expect(await runtime.persistence.list('Task')).toEqual([]);
  });

  it('refuses an unknown trait or orbital the same way', async () => {
    const runtime = await setup();
    for (const [orbital, trait] of [['TaskOrbital', 'Nope'], ['Nope', 'TaskPersistor']] as const) {
      const res = await runtime.dispatchExternalInput(orbital, { targetTrait: trait, event: 'DO_CREATE', payload: {} });
      expect(res.rejections?.[0]?.code).toBe('not-an-external-input');
    }
  });

  it('lists the declared inputs', async () => {
    const runtime = await setup();
    expect(runtime.listExternalInputs().map((i) => `${i.orbital}.${i.trait}.${i.event}`)).toEqual([
      'TaskOrbital.TaskPersistor.DO_CREATE',
    ]);
  });

  it('control: the app\'s own event channel still delivers non-input events, under the same policy', async () => {
    const runtime = await setup();
    const res = await runtime.processOrbitalEvent('TaskOrbital', { event: 'SAVE', payload: { title: 'From UI' } });
    expect(res.effectResults?.some((r) => r.denied === true)).toBe(true);
    expect(await runtime.persistence.list('Task')).toEqual([]);
  });
});

describeWithMemoryKernel('OrbitalServerRuntime with no program registered', () => {
  const bare = async () => new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });

  it('answers a typed not-an-external-input, never a thrown error', async () => {
    const res = await (await bare()).dispatchExternalInput('TaskOrbital', { targetTrait: 'TaskPersistor', event: 'DO_CREATE', payload: {} });
    expect(res.success).toBe(false);
    expect(res.rejections).toEqual([{ code: 'not-an-external-input', trait: 'TaskPersistor', event: 'DO_CREATE' }]);
  });

  it('B5 (G-ORBITAL-SHELL-TYPESCRIPT-214): the refusal is the kernel\'s, in its one wording', async () => {
    const res = await (await bare()).dispatchExternalInput('TaskOrbital', { targetTrait: 'TaskPersistor', event: 'DO_CREATE', payload: {} });
    expect(res.error).toBe('TaskPersistor.DO_CREATE is not a declared external input');
  });

  it('control: a registered program refuses an undeclared input in that same wording', async () => {
    const res = await (await setup()).dispatchExternalInput('TaskOrbital', { targetTrait: 'TaskPersistor', event: 'SAVE', payload: { title: 'x' } });
    expect(res.error).toBe('TaskPersistor.SAVE is not a declared external input');
  });

  it('a_wire_request_with_no_program_is_answered_its_refusal', async () => {
    const answered = await (await bare()).dispatchEventRequest('TaskOrbital', { event: 'SAVE', targetTrait: 'TaskPersistor' }, false, false, true);
    if (!answered.ok) throw new Error(answered.error);
    expect(answered.response.success).toBe(false);
    expect(answered.response.error).toBe('Orbital not found: TaskOrbital');
    expect(answered.response).not.toHaveProperty('clientView');
  }, 5000);

  it('control: a registered program\'s wire request answers its view', async () => {
    const answered = await (await setup()).dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE', targetTrait: 'TaskPersistor', payload: { title: 'x' } }, false, false, true);
    if (!answered.ok) throw new Error(answered.error);
    expect(answered.response).not.toHaveProperty('clientView');
  }, 5000);

  it('a kernel answer to a wire request with no view is a typed internal error, never sent', async () => {
    const runtime = await setup();
    const engine = runtime['kernelEngine'];
    if (engine === null) throw new Error('the runtime has no kernel');
    vi.spyOn(engine, 'evaluate').mockResolvedValueOnce({ success: true, transitioned: true, states: {}, emittedEvents: [] });
    const answered = await runtime.dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE', targetTrait: 'TaskPersistor', payload: { title: 'x' } }, false, false, true);
    expect(answered.ok === false && answered.status).toBe(500);
  }, 5000);

  const answeredWithNoView = async (clientId?: string) => {
    const runtime = await setup();
    const engine = runtime['kernelEngine'];
    if (engine === null) throw new Error('the runtime has no kernel');
    vi.spyOn(engine, 'evaluate').mockResolvedValueOnce({ success: true, transitioned: true, states: {}, emittedEvents: [] });
    return runtime.dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE', targetTrait: 'TaskPersistor', payload: { title: 'x' }, ...(clientId !== undefined ? { clientId } : {}) }, false);
  };

  it('a client-named request answered with no view fails, never the whole answer', async () => {
    const answered = await answeredWithNoView('tab-1');
    expect(answered.ok === false && answered.status).toBe(500);
  }, 5000);

  it('a program request answered with no view fails the same way', async () => {
    const answered = await answeredWithNoView();
    expect(answered.ok === false && answered.status).toBe(500);
  }, 5000);

  it('answers an inbound delivery with the kernel\'s 404', async () => {
    const answer = await (await bare()).deliverInbound('hook', { headers: {}, rawBody: '{}' });
    expect(answer.status).toBe(404);
  });

  it('control: once a program is registered the same input is declared', async () => {
    const res = await (await setup()).dispatchExternalInput('TaskOrbital', { targetTrait: 'TaskPersistor', event: 'DO_CREATE', payload: { title: 'x' } });
    expect(res.rejections?.[0]?.code).not.toBe('not-an-external-input');
  });
});

describeWithMemoryKernel('OrbitalServerRuntime.dispatchEventRequest (program/dispatch event requests)', () => {
  const tasks = async (runtime: OrbitalServerRuntime) =>
    (await runtime.persistence.list('Task')).map((row) => row['title']);

  it('dispatches any event as the session identity, ignoring a user the request names', async () => {
    const runtime = await setup();
    const answered = await runtime.dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE', targetTrait: 'TaskPersistor', payload: { title: 'by alice' }, user: ALICE }, false);
    expect(answered.ok && answered.response.effectResults?.some((r) => r.denied === true)).toBe(true);
    const control = await runtime.dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE', targetTrait: 'TaskPersistor', payload: { title: 'by nobody' } }, false);
    expect(control.ok && control.response.effectResults?.some((r) => r.denied === true)).toBe(true);
    expect(await tasks(runtime)).toEqual([]);
  });

  it('admits only a declared input when input is set', async () => {
    const runtime = await setup();
    const refused = await runtime.dispatchEventRequest('TaskOrbital', { event: 'SAVE', targetTrait: 'TaskPersistor', payload: { title: 'x' } }, true);
    expect(refused.ok && refused.response.rejections?.[0]?.code).toBe('not-an-external-input');
    const admitted = await runtime.dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE', targetTrait: 'TaskPersistor', payload: { title: 'declared' } }, true);
    expect(admitted.ok && admitted.response.rejections?.[0]?.code).not.toBe('not-an-external-input');
  });

  it('fails an unknown orbital with the route code', async () => {
    const runtime = await setup();
    expect(await runtime.dispatchEventRequest('Nowhere', { event: 'SAVE', targetTrait: 'TaskPersistor' }, false))
      .toEqual({ ok: false, error: 'ORBITAL_NOT_FOUND 404: Orbital not found: Nowhere', code: 'ORBITAL_NOT_FOUND', status: 404 });
    const noTrait = await runtime.dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE' }, true);
    expect(noTrait.ok === false && noTrait.code).toBe('NO_TRAIT');
  });
});

// Twin of `the_client_view_drops_an_emit_only_server_traits_listen_to` (orbital-core exec_dist/server_frame_echo.rs, EXEC-DIST-8):
// a `wire` answer is the kernel's client view, so an emit only server traits hear never reaches the browser.
describeWithMemoryKernel('OrbitalServerRuntime.dispatchEventRequest answers a browser the kernel client view (EXEC-DIST-8)', () => {
  const idle = (arms: Array<Record<string, unknown>>) => ({ states: [{ name: 'idle', isInitial: true }], transitions: arms });
  const handoff = (): OrbitalSchema => ({
    name: 'handoff-app',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Main',
      pages: [],
      entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [
        { name: 'Source', linkedEntity: 'Job', emits: [{ event: 'OUTSIDE', scope: 'external' }],
          stateMachine: idle([{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'button', label: 'Go', action: 'GO' }]] }, { from: 'idle', to: 'idle', event: 'GO', effects: [['emit', 'HANDOFF', { blob: 'server-only-payload' }], ['emit', 'PAINT', { label: 'for-the-client' }], ['emit', 'OUTSIDE', {}]] }]) },
        { name: 'Sink', linkedEntity: 'Job', listens: [{ event: 'HANDOFF', triggers: 'TAKE', source: { kind: 'trait', trait: 'Source' } }],
          stateMachine: idle([{ from: 'idle', to: 'idle', event: 'TAKE', effects: [] }]) },
        { name: 'Painter', linkedEntity: 'Job', dispatch: 'client', listens: [{ event: 'PAINT', triggers: 'SHOW', source: { kind: 'trait', trait: 'Source' } }],
          stateMachine: idle([{ from: 'idle', to: 'idle', event: 'SHOW', effects: [] }]) },
      ],
    }],
  } as OrbitalSchema);
  const emitted = async (wire: boolean) => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(handoff());
    const answered = await runtime.dispatchEventRequest('Main', { event: 'GO', targetTrait: 'Source' }, false, false, wire);
    if (!answered.ok) throw new Error(answered.error);
    return answered.response.emittedEvents.map((e) => e.event);
  };

  it('a wire answer drops an emit only server traits listen to', async () => {
    expect(await emitted(true)).not.toContain('HANDOFF');
  });

  it('control: a wire answer keeps the emit a client trait hears and the external one', async () => {
    const names = await emitted(true);
    expect(names).toContain('PAINT');
    expect(names).toContain('OUTSIDE');
  });

  it('a wire answer is the view the kernel made with the run, not a second judgement', async () => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(handoff());
    const engine = runtime['kernelEngine'];
    if (engine === null) throw new Error('the runtime has no kernel');
    const evaluated = vi.spyOn(engine, 'evaluate');
    const answered = await runtime.dispatchEventRequest('Main', { event: 'GO', targetTrait: 'Source' }, false, false, true);
    if (!answered.ok) throw new Error(answered.error);
    const full = await evaluated.mock.results[0]?.value;
    expect(full?.clientView).toBeDefined();
    expect(answered.response).toEqual(full?.clientView);
    expect(answered.response).not.toHaveProperty('clientView');
  });

  it('control: without wire the answer keeps an emit only server traits hear', async () => {
    expect(await emitted(false)).toContain('HANDOFF');
  });
});

// Twin of `the_client_view_keeps_a_server_traits_held_field_no_browser_step_reads_on_the_host` and its control (orbital-core
// exec_dist/server_frame_echo.rs, EXEC-DIST-8): a wire answer sends a session's frames narrowed to the fields the browser reads.
describeWithMemoryKernel('OrbitalServerRuntime.dispatchEventRequest sends a browser only the frame fields it reads (EXEC-DIST-8)', () => {
  const held = (): OrbitalSchema => ({
    name: 'held-app',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Main',
      pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Holder' }] }],
      entity: { name: 'Box', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'blob', type: 'string' }, { name: 'label', type: 'string' }] },
      traits: [
        { name: 'Holder', linkedEntity: 'Box',
          stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'GO', name: 'GO', input: true }], transitions: [
            { from: 'idle', to: 'idle', event: 'INIT', effects: [['call-service', 'mailer', 'send', { body: '@entity.blob' }, { emit: { success: 'TAKEN' } }]] },
            { from: 'idle', to: 'idle', event: 'TAKEN', effects: [] },
            { from: 'idle', to: 'idle', event: 'GO', effects: [['set', '@entity.blob', 'a-large-held-value'], ['set', '@entity.label', 'shown'], ['render-ui', 'main', { type: 'typography', content: 'Now @entity.label' }]] },
          ] } },
      ],
    }],
  } as OrbitalSchema);
  const holder = async (wire: boolean): Promise<Record<string, unknown>> => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(held());
    const answered = await runtime.dispatchEventRequest('Main', { event: 'GO', targetTrait: 'Holder' }, false, false, wire);
    if (!answered.ok) throw new Error(answered.error);
    const fields: Record<string, unknown> = {};
    for (const op of answered.response.frames?.ops ?? []) {
      if (op[0] === 'put' && op[1] === 'Holder') Object.assign(fields, op[2]);
      if (op[0] === 'set' && op[1].Holder) Object.assign(fields, op[1].Holder);
    }
    return fields;
  };

  it('a wire answer keeps a held field no browser step reads on the host', async () => {
    expect(await holder(true)).not.toHaveProperty('blob');
  });

  it('control: a wire answer keeps the field a render reads, and without wire every written field', async () => {
    expect(await holder(true)).toHaveProperty('label', 'shown');
    expect(await holder(false)).toHaveProperty('blob', 'a-large-held-value');
  });
});

// Twin of `a_browser_asked_input_that_no_route_page_places_is_refused` (orbital-shell-rust runtime.rs, G-CROSS-959), asked
// by a program's own `program/dispatch`, as std-http-dispatch asks it.
describeWithMemoryKernel('OrbitalServerRuntime program/dispatch carries the door a program states (G-CROSS-959)', () => {
  const desk = (client: boolean): OrbitalSchema => ({
    name: 'desk-app',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Desk',
      pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Agent' }] }],
      entity: { name: 'Note', persistence: 'persistent', create_policy: true, fields: [{ name: 'id', type: 'string', primaryKey: true }, { name: 'title', type: 'string' }] },
      traits: [
        { name: 'Agent', linkedEntity: 'Note',
          stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'GO', name: 'GO' }, { key: 'DONE', name: 'DONE' }], transitions: [
            { from: 'idle', to: 'idle', event: 'GO', effects: [['program/dispatch', 'Desk.Notes.ADD_NOTE', { title: 'asked' }, { orbital: 'Desk', targetTrait: 'Notes', event: 'ADD_NOTE', input: true, wire: true, client }, { key: 'ask', emit: { success: 'DONE', failure: 'DONE' } }]] },
            { from: 'idle', to: 'idle', event: 'DONE', effects: [] },
          ] } },
        { name: 'Notes', linkedEntity: 'Note',
          stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'ADD_NOTE', name: 'Add note', input: true, payloadSchema: [{ name: 'title', type: 'string', required: true }] }], transitions: [
            { from: 'idle', to: 'idle', event: 'ADD_NOTE', effects: [['persist', 'create', 'Note', { title: '@payload.title' }]] },
          ] } },
      ],
    }],
  } as OrbitalSchema);
  const asked = async (client: boolean) => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(desk(client));
    runtime.setHostDispatchSink(() => {});
    const dispatched = vi.spyOn(runtime, 'dispatchEventRequest');
    await runtime.processOrbitalEvent('Desk', { event: 'GO', targetTrait: 'Agent' });
    await vi.waitFor(() => expect(dispatched.mock.results[0]?.value).toBeDefined());
    const answered = await dispatched.mock.results[0]?.value;
    if (!answered?.ok) throw new Error(answered?.error ?? 'the request was not dispatched');
    return { answered, notes: (await runtime.persistence.list('Note')).map((row) => row['title']) };
  };

  it('a browser-asked input no route page places is refused', async () => {
    const { answered, notes } = await asked(true);
    expect(answered.response.rejections?.[0]?.code).toBe('not-client-sendable');
    expect(notes).toEqual([]);
  });

  it('control: a server-asked input is admitted', async () => {
    const { answered, notes } = await asked(false);
    expect(answered.response.rejections ?? []).toEqual([]);
    expect(notes).toEqual(['asked']);
  });
});

// A wire input request is answered the kernel's client view, made with the run, and its stream is projected (EXEC-DIST-8, EXEC-FIELD-3).
describeWithMemoryKernel('OrbitalServerRuntime.dispatchEventRequest runs a wire input as a wire request', () => {
  const idle = (arms: Array<Record<string, unknown>>) => ({ states: [{ name: 'idle', isInitial: true }], transitions: arms });
  const handoff = (): OrbitalSchema => ({
    name: 'input-handoff-app',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Main',
      pages: [],
      entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [
        { name: 'Source', linkedEntity: 'Job', emits: [{ event: 'OUTSIDE', scope: 'external' }],
          stateMachine: { ...idle([{ from: 'idle', to: 'idle', event: 'GO', effects: [['emit', 'HANDOFF', { blob: 'server-only-payload' }], ['emit', 'OUTSIDE', {}]] }]), events: [{ key: 'GO', name: 'GO', input: true }] } },
        { name: 'Sink', linkedEntity: 'Job', listens: [{ event: 'HANDOFF', triggers: 'TAKE', source: { kind: 'trait', trait: 'Source' } }],
          stateMachine: idle([{ from: 'idle', to: 'idle', event: 'TAKE', effects: [] }]) },
      ],
    }],
  } as OrbitalSchema);

  it('answers the view made with the run and streams only what it holds', async () => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(handoff());
    const engine = runtime['kernelEngine'];
    if (engine === null) throw new Error('the runtime has no kernel');
    const evaluated = vi.spyOn(engine, 'evaluate');
    const answered = await runtime.dispatchEventRequest('Main', { event: 'GO', targetTrait: 'Source' }, true, true, true, false);
    if (!answered.ok) throw new Error(answered.error);
    const full = await evaluated.mock.results[0]?.value;
    expect(full?.clientView).toBeDefined();
    expect(answered.response).toEqual(full?.clientView);
    const streamed = (answered.streamItems ?? []).flatMap((item) => (item.type === 'event' ? [item.data.event] : []));
    expect(streamed).toContain('OUTSIDE');
    expect(streamed).not.toContain('HANDOFF');
  });
});

// Twin of `a_non_wire_stream_withholds_a_row_the_asker_may_not_read` (orbital-shell-rust runtime.rs): a request naming a
// client is answered the judged view of its answer, wire or not.
describeWithMemoryKernel('OrbitalServerRuntime.dispatchEventRequest judges a non-wire answer for the client it names', () => {
  const vault = (readPolicy: SExpr = ['=', '@entity.owner', 'open'], routed = false): OrbitalSchema => ({
    name: 'vault-app',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Vault',
      pages: routed ? [{ name: 'Home', path: '/', traits: [{ ref: 'Teller' }] }] : [],
      entity: {
        name: 'Secret', persistence: 'runtime', read_policy: readPolicy,
        fields: [{ name: 'id', type: 'string' }, { name: 'owner', type: 'string' }],
      },
      traits: [{
        name: 'Teller', linkedEntity: 'Secret',
        emits: [{ event: 'TOLD', scope: 'external', payloadSchema: [{ name: 'one', type: 'object', entity: 'Secret' }] }],
        stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'TELL', name: 'TELL', input: true }], transitions: [{ from: 'idle', to: 'idle', event: 'TELL', effects: [
          ['emit', 'TOLD', { one: { id: 'row-bo', owner: 'bo' } }],
          ['emit', 'TOLD', { one: { id: 'row-open', owner: 'open' } }],
        ] }] },
      }],
    }],
  } as OrbitalSchema);
  const mounted = async (readPolicy?: SExpr, routed?: boolean) => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(vault(readPolicy, routed));
    return runtime;
  };
  const told = async (clientId?: string) => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(vault());
    if (clientId !== undefined) await runtime.processOrbitalEvent('Vault', { event: 'INIT', clientId, mount: [] });
    const answered = await runtime.dispatchEventRequest('Vault', { event: 'TELL', targetTrait: 'Teller', ...(clientId !== undefined ? { clientId } : {}) }, false, true, false, false);
    if (!answered.ok) throw new Error(answered.error);
    return JSON.stringify([answered.response, answered.streamItems]);
  };

  it('a client-named answer and its complete item lose the row the client may not read', async () => {
    const answered = await told('tab-1');
    expect(answered).toContain('row-open');
    expect(answered).not.toContain('row-bo');
  });

  it('a program caller is told the kernel\'s judged view, not the whole answer', async () => {
    const answered = await told();
    expect(answered).toContain('row-open');
    expect(answered).not.toContain('row-bo');
  });

  it('a client-named external input is answered without the row the client may not read', async () => {
    const runtime = await mounted(undefined, true);
    await runtime.processOrbitalEvent('Vault', { event: 'INIT', clientId: 'tab-1', mount: [] });
    const answered = await runtime.dispatchExternalInput('Vault', { targetTrait: 'Teller', event: 'TELL', payload: {}, clientId: 'tab-1' });
    expect(answered.success).toBe(true);
    expect(answered).not.toHaveProperty('clientView');
    expect(JSON.stringify(answered)).toContain('row-open');
    expect(JSON.stringify(answered)).not.toContain('row-bo');
  }, 5000);

  const PROGRAM_OR_OPEN: SExpr = ['or', ['=', '@user.program', true], ['=', '@entity.owner', 'open']];
  const outside = (runtime: OrbitalServerRuntime) => runtime.dispatchExternalInput('Vault', { targetTrait: 'Teller', event: 'TELL', payload: {} });

  it('an outside input naming no client, for an event no screen offers, is refused', async () => {
    const answered = await outside(await mounted(PROGRAM_OR_OPEN));
    expect(answered.success).toBe(false);
    expect(answered.rejections?.[0]?.code).toBe('not-client-sendable');
    expect(JSON.stringify(answered)).not.toContain('row-open');
  }, 5000);

  it('control: one a screen offers runs as the signed-out visitor, never the program', async () => {
    const answered = await outside(await mounted(PROGRAM_OR_OPEN, true));
    expect(answered.success).toBe(true);
    expect(JSON.stringify(answered)).toContain('row-open');
    expect(JSON.stringify(answered)).not.toContain('row-bo');
  }, 5000);

  it('processOrbitalEvent answers the client it names the judged view', async () => {
    const runtime = await mounted();
    await runtime.processOrbitalEvent('Vault', { event: 'INIT', clientId: 'tab-1', mount: [] });
    const answered = await runtime.processOrbitalEvent('Vault', { event: 'TELL', targetTrait: 'Teller', clientId: 'tab-1' });
    expect(answered).not.toHaveProperty('clientView');
    expect(JSON.stringify(answered)).toContain('row-open');
    expect(JSON.stringify(answered)).not.toContain('row-bo');
  }, 5000);

  it('processOrbitalEvent with no client answers the signed-out visitor, never the program', async () => {
    const runtime = await mounted(PROGRAM_OR_OPEN);
    const answered = await runtime.processOrbitalEvent('Vault', { event: 'TELL', targetTrait: 'Teller' });
    expect(JSON.stringify(answered)).toContain('row-open');
    expect(JSON.stringify(answered)).not.toContain('row-bo');
  }, 5000);
});

describeWithMemoryKernel("OrbitalServerRuntime program/resolve-rows (rows resolve for the requesting session's identity, EXEC-IDENTITY-1)", () => {
  const OWNED: SExpr = ['=', ['object/get', '@entity', 'ownerId'], '@user.id'];
  const ownedNotes = async () => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register({
      name: 'ResolveApp',
      typeContractVersion: 1,
      version: '1.0.0',
      orbitals: [{
        name: 'Notes',
        pages: [],
        entity: {
          name: 'Note', persistence: 'persistent', read_policy: OWNED,
          fields: [{ name: 'id', type: 'string', primaryKey: true }, { name: 'ownerId', type: 'string' }],
        },
        traits: [{
          name: 'NoteBrowse', linkedEntity: 'Note',
          stateMachine: { states: [{ name: 'idle', isInitial: true }], transitions: [{ from: 'idle', to: 'idle', event: 'LIST' }] },
        }],
      }],
    });
    for (const [id, ownerId] of [['a1', 'alice'], ['a2', 'alice'], ['b1', 'bob']]) await runtime.persistence.create('Note', { id, ownerId });
    return runtime;
  };
  const reference = { entityType: 'Note', ids: ['a1', 'b1', 'a2'], total: 3, query: {} };
  const ids = (page: { rows: ReadonlyArray<{ id?: unknown }> }) => page.rows.map((row) => row.id);

  it('answers only the rows the anonymous viewer may read when the session bound no identity', async () => {
    const runtime = await ownedNotes();
    const ports = runtime.servicePorts({ orbital: 'Notes', trait: 'NoteBrowse' }, undefined, () => {});
    const anonymous = await ports.resolveRows?.(reference, undefined);
    expect(anonymous && ids(anonymous)).toEqual([]);
    expect(anonymous?.total).toBe(0);
    await runtime.processOrbitalEvent('Notes', { event: 'INIT', clientId: 'tab-without-identity', mount: [] });
    const unbound = await ports.resolveRows?.(reference, 'tab-without-identity');
    expect(unbound && ids(unbound)).toEqual([]);
  });

  it('fails a reference naming an entity no orbital declares', async () => {
    const runtime = await ownedNotes();
    await expect(runtime.resolveRows({ ...reference, entityType: 'Nothing' }, undefined)).rejects.toThrow('no registered orbital declares this entity');
  });
});

describeWithMemoryKernel('OrbitalServerRuntime.deliverInbound with a keyed host ask and no host-dispatch sink (EXEC-INBOUND-1)', () => {
  const asking = (keyed: boolean): OrbitalSchema => ({
    name: 'ask-hook-app',
    typeContractVersion: 1,
    version: '1.0.0',
    inbound: ['ask'],
    orbitals: [{
      name: 'Desk',
      pages: [],
      entity: { name: 'Note', persistence: 'persistent', create_policy: true, fields: [{ name: 'id', type: 'string', primaryKey: true }, { name: 'title', type: 'string' }] },
      traits: [
        { name: 'Hook', linkedEntity: 'Note', emits: [{ event: 'ASKED' }],
          stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'ASK', name: 'ASK', inbound: { name: 'ask', answers: 'ASKED' } }, { key: 'DONE', name: 'DONE' }], transitions: [
            { from: 'idle', to: 'idle', event: 'ASK', effects: [keyed
              ? ['program/dispatch', 'Desk.Notes.ADD_NOTE', { title: 'asked' }, { orbital: 'Desk', targetTrait: 'Notes', event: 'ADD_NOTE', input: true }, { key: 'ask', emit: { success: 'DONE', failure: 'DONE' } }]
              : ['emit', 'ASKED', { status: 200, body: 'done' }]] },
            { from: 'idle', to: 'idle', event: 'DONE', effects: [['emit', 'ASKED', { status: 200, body: 'done' }]] },
          ] } },
        { name: 'Notes', linkedEntity: 'Note',
          stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'ADD_NOTE', name: 'Add note', input: true, payloadSchema: [{ name: 'title', type: 'string', required: true }] }], transitions: [
            { from: 'idle', to: 'idle', event: 'ADD_NOTE', effects: [['persist', 'create', 'Note', { title: '@payload.title' }]] },
          ] } },
      ],
    }],
  } as OrbitalSchema);
  const delivered = async (keyed: boolean) => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(asking(keyed));
    return runtime.deliverInbound('ask', { headers: {}, rawBody: '{}' });
  };

  // G-ORBITAL-CORE-619: the embedded hook door answers before a deferred keyed ask completes.
  it.fails('a hook answered by the success event of a keyed host ask is answered on a runtime with no sink', async () => {
    expect(await delivered(true)).toEqual({ status: 200, body: 'done' });
  }, 5000);

  it('control: a hook answered inside its delivering dispatch is answered', async () => {
    expect(await delivered(false)).toEqual({ status: 200, body: 'done' });
  }, 5000);
});

// Twin of `an_inbound_delivery_naming_a_session_runs_as_that_sessions_identity` (orbital-shell-rust runtime.rs, EXEC-INBOUND-1).
describeWithMemoryKernel('OrbitalServerRuntime program/dispatch delivers an inbound request as the session it names', () => {
  const ISSUER = 'unsigned-issuer@example.com';
  const hooked = (clientId?: string): OrbitalSchema => ({
    name: 'who-app',
    typeContractVersion: 1,
    version: '1.0.0',
    inbound: ['who'],
    orbitals: [
      {
        name: 'Identity',
        pages: [],
        entity: { name: 'Principal', identity: true, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [{ name: 'Signer', linkedEntity: 'Principal',
          stateMachine: { states: [{ name: 'idle', isInitial: true }], transitions: [{ from: 'idle', to: 'idle', event: 'SIGN_IN', effects: [
            ['let', [['v', ['jws/verify', '@payload.token', [], { issuer: ISSUER, audience: 'test', allowUnsigned: true }]]], ['identity/sign-in', '@v']],
          ] }] } }],
      },
      // The twin's `who_hook_program` orbital.
      {
        name: 'WhoHooked',
        pages: [],
        entity: { name: 'WhoRun', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'status', type: 'number' }, { name: 'body', type: 'string' }, { name: 'got', type: 'string' }] },
        osGrants: { proc: [{ target: 'mailbox', kinds: ['post'] }] },
        traits: [
          { name: 'Caller', linkedEntity: 'WhoRun',
            stateMachine: { states: [{ name: 'idle', isInitial: true }, { name: 'done' }, { name: 'failed' }], events: [{ key: 'GO', name: 'Go' }, { key: 'DONE', name: 'Done' }, { key: 'FAILED', name: 'Failed' }], transitions: [
              { from: 'idle', to: 'idle', event: 'GO', effects: [['program/dispatch', { inbound: 'who', body: '{}', headers: {}, ...(clientId !== undefined ? { clientId } : {}) }, { emit: { success: 'DONE', failure: 'FAILED' } }]] },
              { from: 'idle', to: 'done', event: 'DONE', effects: [['set', '@entity.status', '@payload.value.status'], ['set', '@entity.body', '@payload.value.body']] },
              { from: 'idle', to: 'failed', event: 'FAILED', effects: [['set', '@entity.got', '@payload.error']] },
            ] } },
          { name: 'Who', linkedEntity: 'WhoRun', emits: [{ event: 'WHO_ANSWERED' }],
            stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'WHO', name: 'WHO', inbound: { name: 'who', answers: 'WHO_ANSWERED' } }], transitions: [
              { from: 'idle', to: 'idle', event: 'WHO', effects: [['emit', 'WHO_ANSWERED', { status: 200, body: '@user.id' }]] },
            ] } },
        ],
      },
    ],
  } as OrbitalSchema);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const answeredBody = async (clientId?: string) => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(hooked(clientId));
    await runtime.processOrbitalEvent('Identity', { event: 'INIT', clientId: 'tab-alice', mount: [] });
    const token = `${part({ alg: 'none', typ: 'JWT' })}.${part({ iss: ISSUER, aud: 'test', sub: 'alice', exp: 4_000_000_000 })}.`;
    await runtime.processOrbitalEvent('Identity', { event: 'SIGN_IN', targetTrait: 'Signer', clientId: 'tab-alice', payload: { token } });
    const went = await runtime.processOrbitalEvent('WhoHooked', { event: 'GO', targetTrait: 'Caller' });
    expect(went.error).toBeUndefined();
    expect((went.effectResults ?? []).filter((result) => !result.success)).toEqual([]);
    expect(went.emittedEvents.filter((emitted) => emitted.event === 'FAILED')).toEqual([]);
    expect(went.states).toMatchObject({ Caller: 'done' });
    return went.emittedEvents.filter((emitted) => emitted.event === 'DONE').map((emitted) => emitted.payload);
  };

  it('the hook reads the named session\'s identity', async () => {
    expect(await answeredBody('tab-alice')).toMatchObject([{ value: { status: 200, body: 'alice' } }]);
  }, 5000);

  it('control: a delivery naming no session runs as no one', async () => {
    expect(await answeredBody()).toMatchObject([{ value: { status: 200, body: 'anonymous' } }]);
  }, 5000);
});

// Twin of the Rust shell's C-18: an input's live items are attributed to the client it names, like any request's.
describeWithMemoryKernel('OrbitalServerRuntime attributes an input request to the client it names (C-18)', () => {
  const sent = async (clientId?: string) => {
    const runtime = await setup();
    if (clientId !== undefined) await runtime.processOrbitalEvent('TaskOrbital', { event: 'INIT', clientId, mount: [] });
    const engine = runtime['kernelEngine'];
    if (engine === null) throw new Error('the runtime has no kernel');
    const items = vi.spyOn(engine, 'liveItems');
    const answered = await runtime.dispatchEventRequest('TaskOrbital', { event: 'DO_CREATE', targetTrait: 'TaskPersistor', payload: { title: 'x' }, ...(clientId !== undefined ? { clientId } : {}) }, true);
    if (!answered.ok) throw new Error(answered.error);
    return items;
  };

  it('c18_an_inputs_rowless_item_reaches_its_causer', async () => {
    expect(await sent('tab-1')).toHaveBeenLastCalledWith(expect.anything(), 'tab-1');
  }, 5000);

  it('control_c18_an_inputs_row_writes_reach_other_clients', async () => {
    expect(await sent()).toHaveBeenLastCalledWith(expect.anything(), undefined);
  }, 5000);
});

// Twin of the kernel's inbound rule (orbital-core kernel/inbound.rs, EXEC-INBOUND-1): a hook's caller is outside the program.
describeWithMemoryKernel('OrbitalServerRuntime.deliverInbound never gives an outside hook program authority', () => {
  const PROGRAM: SExpr = ['=', '@user.program', true];
  const byProgram = { stepOwner: { type: 'string', default: 'program' } };
  const write: SExpr = ['persist', 'create', 'Note', { title: 'from outside' }];
  const answer: SExpr = ['emit', 'MARKED', { status: 200, body: 'done' }];
  const marked = (createPolicy: SExpr, handsOff: boolean): OrbitalSchema => ({
    name: 'mark-hook-app',
    typeContractVersion: 1,
    version: '1.0.0',
    inbound: ['mark'],
    orbitals: [{
      name: 'Desk',
      pages: [],
      entity: { name: 'Note', persistence: 'persistent', create_policy: createPolicy, fields: [{ name: 'id', type: 'string', primaryKey: true }, { name: 'title', type: 'string' }] },
      traits: [
        { name: 'Hook', linkedEntity: 'Note', emits: [{ event: 'MARKED' }, { event: 'WRITE' }], config: byProgram,
          stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'MARK', name: 'MARK', inbound: { name: 'mark', answers: 'MARKED' } }], transitions: [
            { from: 'idle', to: 'idle', event: 'MARK', effects: [handsOff ? ['emit', 'WRITE', {}] : write, answer] },
          ] } },
        { name: 'Writer', linkedEntity: 'Note', config: byProgram, listens: [{ event: 'WRITE', triggers: 'STORE', source: { kind: 'trait', trait: 'Hook' } }],
          stateMachine: { states: [{ name: 'idle', isInitial: true }], transitions: [{ from: 'idle', to: 'idle', event: 'STORE', effects: [write] }] } },
      ],
    }],
  } as OrbitalSchema);
  const delivered = async (createPolicy: SExpr, handsOff: boolean) => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(marked(createPolicy, handsOff));
    await runtime.deliverInbound('mark', { headers: {}, rawBody: '{}' });
    return (await runtime.persistence.list('Note')).map((row) => row['title']);
  };

  // G-ORBITAL-SHELL-TYPESCRIPT-274: red until the kernel records an inbound event as an outside caller's.
  it('a hook trait with stepOwner program does not create a row only the program may create', async () => {
    expect(await delivered(PROGRAM, false)).toEqual([]);
  }, 5000);

  it('control: the same handler sending to a trait that declares stepOwner program writes', async () => {
    expect(await delivered(PROGRAM, true)).toEqual(['from outside']);
  }, 5000);

  it('control: the same hook creates the row a policy gives anyone', async () => {
    expect(await delivered(true, false)).toEqual(['from outside']);
  }, 5000);
});
