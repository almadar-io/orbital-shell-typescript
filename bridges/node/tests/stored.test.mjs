// The plain Node server leaves the row ask to the host.
// Run: ALMADAR_KERNEL_NODE=<path to kernel.node> node --test crates/orbital-shell-typescript/bridges/node/tests/stored.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures', 'stored');
const { Server } = createRequire(import.meta.url)(process.env.ALMADAR_KERNEL_NODE);
const schema = readFileSync(join(fixtures, 'notes.schema.json'), 'utf8');
const save = JSON.stringify({ event: 'SAVE', targetTrait: 'Draft' });

// `A` emits; `B` hears it in a turn no host posted and runs `effect` there.
function delivery(effect) {
  const orbital = (name, trait, event, effects, listens) => ({
    name,
    entity: { name: `${name}Row`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: trait,
      linkedEntity: `${name}Row`,
      ...(listens ? { listens } : {}),
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }, { name: 'done' }],
        transitions: [{ from: 'idle', to: 'done', event, effects }],
      },
    }],
  });
  return JSON.stringify({
    name: 'delivery',
    typeContractVersion: 1,
    orbitals: [
      orbital('A', 'Sender', 'GO', [['emit', 'PING', {}]]),
      orbital('B', 'Hearer', 'PING', [effect], [{ event: 'PING', triggers: 'PING', source: { kind: 'orbital', orbital: 'A', trait: 'Sender' } }]),
    ],
  });
}

async function woken(effect, withinMs) {
  const server = new Server(delivery(effect), 'whole');
  let wake;
  const heard = new Promise((resolve) => { wake = resolve; });
  server.onReady(() => wake(true));
  let bound;
  const quiet = new Promise((resolve) => { bound = setTimeout(() => resolve(false), withinMs); });
  const started = JSON.parse(server.start('A', JSON.stringify({ event: 'GO', targetTrait: 'Sender' })));
  assert.equal(started.status, 'done');
  try {
    return await Promise.race([heard, quiet]);
  } finally {
    clearTimeout(bound);
    server.free();
  }
}

test('an answer that lands with no host call in progress wakes the host', async () => {
  assert.equal(await woken(['call-service', 'svc', 'work', {}], 5000), true);
});

test('control: a delivery that asks nothing wakes no host', async () => {
  assert.equal(await woken(['emit', 'HEARD', {}], 200), false);
});

test('the plain server leaves the row ask to the host', () => {
  const waiting = JSON.parse(new Server(schema, 'whole').start('Main', save));
  assert.equal(waiting.status, 'await');
  assert.deepEqual(waiting.requests.map((r) => r.request.kind), ['readRow']);
});
