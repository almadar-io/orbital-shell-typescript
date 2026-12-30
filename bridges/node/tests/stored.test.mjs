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

// One trait of one session: ASK holds it on an open service call, and NUDGE can only run after ASK has committed.
const lane = JSON.stringify({
  name: 'lane',
  typeContractVersion: 1,
  orbitals: [{
    name: 'Main',
    pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Asker' }] }],
    entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: 'Asker',
      linkedEntity: 'Job',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }, { name: 'asked' }, { name: 'nudged' }],
        events: [{ key: 'ASK', name: 'ASK' }, { key: 'NUDGE', name: 'NUDGE' }],
        transitions: [
          { from: 'idle', to: 'asked', event: 'ASK', effects: [['call-service', 'svc', 'work', {}]] },
          { from: 'asked', to: 'nudged', event: 'NUDGE' },
        ],
      },
    }],
  }],
});

/** Answers ASK's call, with NUDGE waiting behind it or not; whether the host was told within `withinMs`, and what it took. */
async function woken(queued, withinMs) {
  const server = new Server(lane, 'whole');
  const start = (event, more = {}) => JSON.parse(server.start('Main', JSON.stringify({ event, targetTrait: 'Asker', clientId: 'tab-1', ...more })));
  let bound;
  try {
    start('$MOUNT', { mount: [{ trait: 'Asker', event: 'INIT' }], route: '/' });
    const asked = start('ASK');
    assert.equal(asked.status, 'await');
    if (queued) assert.equal(start('NUDGE').status, 'queued');
    let wake;
    const heard = new Promise((resolve) => { wake = resolve; });
    server.onReady(() => wake(true));
    const quiet = new Promise((resolve) => { bound = setTimeout(() => resolve(false), withinMs); });
    const answers = asked.requests.map(({ id }) => ({ id, answer: { kind: 'service', result: { ok: {} } } }));
    assert.equal(JSON.parse(server.resume(asked.flight, JSON.stringify(answers))).status, 'done');
    return { told: await Promise.race([heard, quiet]), taken: JSON.parse(server.next()) };
  } finally {
    clearTimeout(bound);
    server.free();
  }
}

test('a request that waited behind an open call wakes the host when its answer is ready', async () => {
  const { told, taken } = await woken(true, 5000);
  assert.equal(told, true);
  assert.equal(taken.progress.response.states.Asker, 'nudged');
});

test('control: with nothing waiting the host is not woken', async () => {
  const { told, taken } = await woken(false, 200);
  assert.equal(told, false);
  assert.equal(taken, null);
});

test('the plain server leaves the row ask to the host', () => {
  const waiting = JSON.parse(new Server(schema, 'whole').start('Main', save));
  assert.equal(waiting.status, 'await');
  assert.deepEqual(waiting.requests.map((r) => r.request.kind), ['readRow']);
});
